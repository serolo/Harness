//! Static dispatch only. The renderer cannot select or construct a backend.
//! Each adapter borrows the owner supplied by its trusted caller. Specialized
//! grants (chat, registration and agent cleanup) stay with their current owners.
use serde_json::Value;

pub(crate) trait Backend {
    type Start;
    type Handle;
    type Error;

    fn ping(&self) -> Result<Value, Self::Error>;
    fn open(&self, start: Self::Start) -> Result<Self::Handle, Self::Error>;
    fn cancel(&self, handle: &Self::Handle) -> Result<(), Self::Error>;
}

#[cfg(test)]
pub(crate) mod session;

#[cfg(all(test, target_os = "macos"))]
mod isolation;

#[cfg(test)]
mod recovery;
#[cfg(test)]
mod storage;

#[cfg(test)]
mod reads;

#[cfg(test)]
mod workspace;
