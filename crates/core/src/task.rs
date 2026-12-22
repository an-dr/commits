//! Runs an async function of the core without a runtime: it stops when it needs
//! the host, and goes on when the host brings the answers.

use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

use serde::Serialize;
use serde_json::Value;

use crate::system::{Answer, Request, System};

/// What the host does next.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    /// Carry these out, at the same time where possible, then resume with every answer.
    Requests(Vec<(u32, Request)>),
    /// The operation ended with this reply.
    Done(Value),
}

/// One running operation.
pub struct Task {
    system: System,
    work: Pin<Box<dyn Future<Output = Value>>>,
}

impl Task {
    pub fn new<F: Future<Output = Value> + 'static>(work: impl FnOnce(System) -> F) -> Self {
        let system = System::default();
        Self { work: Box::pin(work(system.clone())), system }
    }

    /// Goes on with the answers to the last step's requests; the first time there are none.
    pub fn resume(&mut self, answers: Vec<(u32, Answer)>) -> Step {
        self.system.exchange.borrow_mut().answers.extend(answers);
        // The host resumes the task itself, so nothing needs waking.
        let polled = self.work.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        if let Poll::Ready(reply) = polled {
            return Step::Done(reply);
        }
        let requests = std::mem::take(&mut self.system.exchange.borrow_mut().requests);
        assert!(!requests.is_empty(), "the operation waits for an answer the host did not give");
        Step::Requests(requests)
    }
}
