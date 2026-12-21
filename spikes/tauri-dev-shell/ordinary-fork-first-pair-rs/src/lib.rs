// Rust Anything 6.1.0 N-API scaffold narrowed to its single string binding.
// No generic binary wire, shared buffers or alternate execution path.
use napi_derive::napi;
mod port;

#[napi(js_name = "replay")]
pub fn replay(encoded: String) -> String {
    port::replay(&encoded).unwrap_or_default()
}

#[cfg(test)]
mod tests;
