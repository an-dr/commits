//! The functions JavaScript calls. Text crosses as UTF-8 bytes in the module's
//! memory. Nothing is freed: the caller uses a new instance for each call or
//! operation and drops it with its memory.

use std::ptr::slice_from_raw_parts_mut;

#[link(wasm_import_module = "host")]
extern "C" {
    /// Receives the message and source line of a panic, before the module stops.
    fn panicked(text: *const u8, length: usize);
}

/// Room for a request of `length` bytes, which the caller fills.
#[no_mangle]
pub extern "C" fn allocate(length: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; length].into_boxed_slice()).cast()
}

/// Answers one call. See [`exchange`].
///
/// # Safety
/// As for [`exchange`].
#[no_mangle]
pub unsafe extern "C" fn call(request: *mut u8, length: usize) -> u64 {
    exchange(request, length, crate::answer)
}

/// Starts this instance's operation. See [`exchange`].
///
/// # Safety
/// As for [`exchange`].
#[no_mangle]
pub unsafe extern "C" fn start(request: *mut u8, length: usize) -> u64 {
    exchange(request, length, crate::start)
}

/// Goes on with this instance's operation. See [`exchange`].
///
/// # Safety
/// As for [`exchange`].
#[no_mangle]
pub unsafe extern "C" fn resume(request: *mut u8, length: usize) -> u64 {
    exchange(request, length, crate::resume)
}

/// Answers the request in memory that [`allocate`] returned. The result holds
/// the reply's address in its lower half and its length in its upper half.
///
/// # Safety
/// `request` and `length` are those of one `allocate` call, used once.
unsafe fn exchange(request: *mut u8, length: usize, answer: fn(&str) -> String) -> u64 {
    std::panic::set_hook(Box::new(|panic| {
        let text = panic.to_string();
        // SAFETY: the host reads `text` before it returns.
        unsafe { panicked(text.as_ptr(), text.len()) };
    }));
    // SAFETY: the caller passes what `allocate` returned.
    let request = unsafe { Box::from_raw(slice_from_raw_parts_mut(request, length)) };
    let request = std::str::from_utf8(&request).expect("a request in UTF-8");
    let reply = Box::leak(answer(request).into_boxed_str());
    (reply.len() as u64) << 32 | reply.as_ptr() as u64
}
