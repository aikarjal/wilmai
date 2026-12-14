// Fixed memory bound for unauthenticated sources. Nothing here is persisted.
use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

const MAX_SOURCES: usize = 4096;
const BURST: u32 = 30;
const WINDOW: Duration = Duration::from_secs(30);

struct Source {
    last: Instant,
    credit: Duration,
    failures: u8,
    window: Instant,
    blocked_until: Instant,
    pending: Arc<Semaphore>,
}

impl Source {
    fn new(now: Instant) -> Self {
        Self {
            last: now,
            credit: Duration::from_secs(BURST.into()),
            failures: 0,
            window: now,
            blocked_until: now,
            pending: Arc::new(Semaphore::new(6)),
        }
    }

    fn admit(&mut self, now: Instant) -> Option<OwnedSemaphorePermit> {
        if now < self.blocked_until {
            return None;
        }
        // One new connection per second, with a burst allowance for parallel reads.
        self.credit = (self.credit + now.saturating_duration_since(self.last))
            .min(Duration::from_secs(BURST.into()));
        self.last = self.last.max(now);
        self.credit = self.credit.checked_sub(Duration::from_secs(1))?;
        self.pending.clone().try_acquire_owned().ok()
    }

    fn failed(&mut self, now: Instant) {
        if now.saturating_duration_since(self.window) >= WINDOW {
            self.window = now;
            self.failures = 0;
        }
        self.failures += 1;
        if self.failures >= 5 {
            self.blocked_until = now + WINDOW;
            self.failures = 0;
            self.window = now;
        }
    }
}

#[derive(Default)]
pub struct Limits {
    sources: Mutex<HashMap<IpAddr, Source>>,
    tunnels: Mutex<HashMap<[u8; 32], Arc<Semaphore>>>,
}

impl Limits {
    pub fn admit(&self, ip: IpAddr, now: Instant) -> Option<OwnedSemaphorePermit> {
        let mut sources = self.sources.lock().unwrap();
        if sources.len() >= MAX_SOURCES && !sources.contains_key(&ip) {
            return None;
        }
        sources
            .entry(ip)
            .or_insert_with(|| Source::new(now))
            .admit(now)
    }

    pub fn failed(&self, ip: IpAddr, now: Instant) {
        if let Some(source) = self.sources.lock().unwrap().get_mut(&ip) {
            source.failed(now);
        }
    }

    pub fn expire(&self, now: Instant) {
        self.sources
            .lock()
            .unwrap()
            .retain(|_, peer| now.saturating_duration_since(peer.last) < Duration::from_secs(60));
    }

    pub fn tunnel(&self, digest: [u8; 32]) -> Option<OwnedSemaphorePermit> {
        let mut tunnels = self.tunnels.lock().unwrap();
        // Keep only entries referenced by active permits.
        tunnels.retain(|_, slots| Arc::strong_count(slots) > 1);
        tunnels
            .entry(digest)
            .or_insert_with(|| Arc::new(Semaphore::new(8)))
            .clone()
            .try_acquire_owned()
            .ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn bounded_sources_refill_and_expire() {
        let limits = Limits::default();
        let now = Instant::now();
        let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
        for _ in 0..BURST {
            assert!(limits.admit(ip, now).is_some());
        }
        assert!(limits.admit(ip, now).is_none());
        assert!(limits.admit(ip, now + Duration::from_secs(1)).is_some());
        for i in 1..MAX_SOURCES {
            assert!(limits.admit(Ipv4Addr::from(i as u32).into(), now).is_some());
        }
        assert!(limits.admit(Ipv4Addr::UNSPECIFIED.into(), now).is_none());
        limits.expire(now + Duration::from_secs(62));
        assert!(limits.sources.lock().unwrap().is_empty());
    }

    #[test]
    fn independent_source_and_token_limits() {
        let limits = Limits::default();
        let now = Instant::now();
        let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);
        let pending: Vec<_> = (0..6).map(|_| limits.admit(ip, now).unwrap()).collect();
        assert!(limits.admit(ip, now).is_none());
        drop(pending);
        for _ in 0..5 {
            assert!(limits.admit(ip, now).is_some());
            limits.failed(ip, now);
        }
        assert!(limits.admit(ip, now).is_none());
        assert!(limits.admit(Ipv4Addr::UNSPECIFIED.into(), now).is_some());
        assert!(limits.admit(ip, now + WINDOW).is_some());
        let mut tunnels: Vec<_> = (0..8).map(|_| limits.tunnel([1; 32]).unwrap()).collect();
        assert!(limits.tunnel([1; 32]).is_none());
        assert!(limits.tunnel([2; 32]).is_some());
        tunnels.pop();
        assert!(limits.tunnel([1; 32]).is_some());
    }
}
