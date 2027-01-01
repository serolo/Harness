//! Re-exec the test binary with a private duplex socket as stdin.
//! Libtest output is never part of the authenticated protocol.
use super::{
    session::{Fault, Session},
    Backend,
};
use crate::protocol::{encode, Decoder, Frame, MAX_REQUEST_FRAME_BYTES, PROTOCOL_VERSION};
use serde_json::{json, Value};
use std::{
    io::{self, Read, Write},
    net::TcpStream,
    os::{
        fd::{AsFd, OwnedFd},
        unix::{net::UnixStream, process::CommandExt},
    },
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(10);

// Only signal our own children. Never signal the recorded PIDs from the observer.
struct Owned(Child);
impl Drop for Owned {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn sleep_child() -> Owned {
    Owned(
        Command::new("/bin/sleep")
            .arg("30")
            .env_clear()
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    )
}

fn socket() -> UnixStream {
    let stream = UnixStream::from(io::stdin().as_fd().try_clone_to_owned().unwrap());
    stream.peer_addr().expect("requires a private socket");
    stream.set_read_timeout(Some(LIMIT)).unwrap();
    stream.set_write_timeout(Some(LIMIT)).unwrap();
    stream
}

fn launch(role: &str, receipt: Option<UnixStream>) -> (Owned, UnixStream) {
    let (local, remote) = UnixStream::pair().unwrap();
    local.set_read_timeout(Some(LIMIT)).unwrap();
    local.set_write_timeout(Some(LIMIT)).unwrap();
    let exe = std::env::current_exe().unwrap();
    let mut command = if let Some(stream) = receipt {
        let mut c = Command::new(&exe);
        c.stderr(Stdio::from(OwnedFd::from(stream)));
        c
    } else {
        let mut c = Command::new("/usr/bin/sandbox-exec");
        c.args(["-p", "(version 1)(allow default)(deny network-outbound)"])
            .arg(exe);
        c
    };
    let child = command
        .env_clear()
        .process_group(0)
        .args([
            "--ignored",
            "--exact",
            &format!("runtime::isolation::{role}"),
        ])
        .stdin(Stdio::from(OwnedFd::from(remote)))
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    (Owned(child), local)
}

fn frame(kind: &str, payload: Value) -> Frame {
    Frame {
        version: PROTOCOL_VERSION,
        generation: 1,
        sequence: 1,
        request_id: "probe".into(),
        kind: kind.into(),
        payload,
    }
}

fn read_frame(pipe: &mut UnixStream, decoder: &mut Decoder) -> Frame {
    let mut buf = [0; 4096];
    let end = Instant::now() + LIMIT;
    loop {
        assert!(Instant::now() < end);
        let n = pipe.read(&mut buf).unwrap();
        assert_ne!(n, 0, "peer exited before handshake");
        let mut frames = decoder.push(&buf[..n]).unwrap();
        if !frames.is_empty() {
            assert_eq!(frames.len(), 1);
            return frames.remove(0);
        }
    }
}

#[test]
#[ignore = "private subprocess entry for forced_parent_death"]
fn worker() {
    let mut pipe = socket();
    // A connection refusal is not evidence of policy enforcement.
    assert_eq!(
        TcpStream::connect(("127.0.0.1", 9))
            .unwrap_err()
            .raw_os_error(),
        Some(libc::EPERM)
    );
    let mut key = [0; 32];
    pipe.read_exact(&mut key).unwrap();
    let request = read_frame(&mut pipe, &mut Decoder::requests(key, 1));
    assert_eq!(
        request,
        frame("request", json!({"channel":"app:ping","payload":null}))
    );
    let mut session = Session::development().unwrap();
    session.start().unwrap();
    let projects = session
        .request(session.scope(), "project:list", Value::Null)
        .unwrap()
        .unwrap();
    assert_eq!(projects.value[0]["id"], "dev-project");
    let backend = session.backend();
    let answer = backend.ping().unwrap();
    let stream = backend.open(()).unwrap();
    let child = sleep_child();
    let response = frame("response", json!({"answer":answer,"child":child.0.id()}));
    pipe.write_all(&encode(&response, &key).unwrap()).unwrap();
    assert_eq!(pipe.read(&mut [0]).unwrap(), 0);
    backend.cancel(&stream).unwrap();
    assert_eq!(session.receive(stream), Err(Fault::Cancelled));
    session.shutdown(LIMIT).unwrap();
    drop(session);
    drop(child);
    io::stderr().write_all(b"drained").unwrap();
}

#[test]
#[ignore = "private subprocess entry for forced_parent_death"]
fn parent() {
    let mut observer = socket();
    let (worker, mut pipe) = launch("worker", None);
    let key: [u8; 32] = rand::random();
    pipe.write_all(&key).unwrap();
    let ping = frame("request", json!({"channel":"app:ping","payload":null}));
    pipe.write_all(&encode(&ping, &key).unwrap()).unwrap();
    let reply = read_frame(&mut pipe, &mut Decoder::new(key, 1));
    let pid = u32::try_from(reply.payload["child"].as_u64().unwrap()).unwrap();
    assert_eq!(reply, frame("response", json!({"answer":"ok","child":pid})));
    observer.write_all(&worker.0.id().to_be_bytes()).unwrap();
    observer.write_all(&pid.to_be_bytes()).unwrap();
    let _ = observer.read(&mut [0]);
}

fn present(pid: u32) -> bool {
    assert!(pid > 1 && pid <= i32::MAX as u32);
    // Signal zero probes existence without delivering a signal.
    if unsafe { libc::kill(pid as i32, 0) } == 0 {
        return true;
    }
    assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
    false
}

#[test]
fn forced_parent_death() {
    let mut sentinel = sleep_child();
    // Separate observation socket, never an application channel. The worker
    // inherits only its write endpoint via stderr through the disposable parent.
    let (mut receipt, sink) = UnixStream::pair().unwrap();
    receipt
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let (mut parent, mut pipe) = launch("parent", Some(sink));
    let ids: [u32; 2] = std::array::from_fn(|_| {
        let mut bytes = [0; 4];
        pipe.read_exact(&mut bytes).unwrap();
        u32::from_be_bytes(bytes)
    });
    assert!(ids.iter().copied().all(present));
    parent.0.kill().unwrap();
    parent.0.wait().unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while ids.iter().copied().any(present) {
        assert!(
            Instant::now() < deadline,
            "worker or owned child survived parent"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    let mut proof = [0; 7];
    receipt.read_exact(&mut proof).unwrap();
    assert_eq!(&proof, b"drained");
    assert!(sentinel.0.try_wait().unwrap().is_none());
}

#[test]
fn helper_rejects_oversize_requests_replay_and_wrong_owners() {
    let key = [42; 32];
    let bytes = encode(&frame("request", Value::Null), &key).unwrap();
    let mut decoder = Decoder::requests(key, 1);
    assert_eq!(decoder.push(&bytes).unwrap().len(), 1);
    assert_eq!(decoder.push(&bytes).unwrap_err().category(), "sequence");
    assert_eq!(
        Decoder::requests([0; 32], 1)
            .push(&bytes)
            .unwrap_err()
            .category(),
        "authentication"
    );
    assert_eq!(
        Decoder::requests(key, 2)
            .push(&bytes)
            .unwrap_err()
            .category(),
        "generation"
    );
    let over = (MAX_REQUEST_FRAME_BYTES as u32 + 1).to_be_bytes();
    assert_eq!(
        Decoder::requests(key, 1)
            .push(&over)
            .unwrap_err()
            .category(),
        "frame-size"
    );
    assert_eq!(
        Decoder::requests(key, 1)
            .push(&vec![0; 2 * MAX_REQUEST_FRAME_BYTES + 1])
            .unwrap_err()
            .category(),
        "buffer-size"
    );
}
