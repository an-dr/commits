//! The single native bones module for Commits, matching `dev-panel`'s `Dashboard` pattern.

use std::path::Path;

use bones_engine::bus::{Bus, Envelope, Handler, Module, ModuleContext, Registry};
use bones_engine::logging::Logger;
use bones_engine_messages::ai::{Request as AiRequest, Result as AiResult};
use bones_engine_messages::deployment::{
    Request as DeploymentRequest, Result as DeploymentResult,
};
use bones_engine_messages::instance::Launched;
use bones_engine_messages::os::{
    self, ClipboardAction, ClipboardRequest, DialogAction, DialogRequest, FetchAction,
    FetchRequest, OpenAction, OpenRequest, Reply as OsReply,
};
use bones_engine_messages::tick::Tick;
use bones_engine_messages::web::{
    self, Command as WebCommand, OpenPanel, PageMessage, PanelSource, SendJson,
};
use bones_engine_messages::{DecodeMessage, Message};

use crate::launch::LaunchData;

use super::core::{BusCommand, CommitsCore, OsCommand};

const OWNER: &str = "commits";
const PANEL: &str = "main";

pub struct CommitsModule {
    core: CommitsCore,
    page: String,
    logger: Logger,
    bus: Option<Bus>,
    registry: Option<Registry>,
    os_reply_topic: String,
    opened: bool,
    handoff_sequence: u32,
}

impl CommitsModule {
    pub fn new(core: CommitsCore, page: String, logger: Logger) -> Self {
        Self {
            core,
            page,
            logger,
            bus: None,
            registry: None,
            os_reply_topic: os::reply_topic(OWNER),
            opened: false,
            handoff_sequence: 0,
        }
    }

    fn open_panel(&mut self) {
        let Some(registry) = &self.registry else {
            return;
        };
        let command = WebCommand::Open(OpenPanel {
            panel: PANEL,
            source: PanelSource::Html(&self.page),
        })
        .encode();
        let _ = registry.call(OWNER, web::ENDPOINT, &command);
    }

    fn send_json(&self, json: &str) {
        let Some(registry) = &self.registry else {
            return;
        };
        let command = WebCommand::SendJson(SendJson { panel: PANEL, json }).encode();
        let _ = registry.call(OWNER, web::ENDPOINT, &command);
    }

    fn publish_bus_command(&self, command: BusCommand) {
        let Some(bus) = &self.bus else {
            return;
        };
        match command {
            BusCommand::Os {
                request_id,
                action,
                value,
            } => match action {
                OsCommand::WriteClipboard => {
                    bus.publish_message(
                        OWNER,
                        &ClipboardRequest {
                            request_id,
                            action: ClipboardAction::Write,
                            value: &value,
                        },
                    );
                }
                OsCommand::OpenUrl => {
                    bus.publish_message(
                        OWNER,
                        &OpenRequest {
                            request_id,
                            action: OpenAction::Url,
                            value: &value,
                        },
                    );
                }
                OsCommand::OpenDirectory => {
                    bus.publish_message(
                        OWNER,
                        &OpenRequest {
                            request_id,
                            action: OpenAction::Directory,
                            value: &value,
                        },
                    );
                }
                OsCommand::PickFolder => {
                    bus.publish_message(
                        OWNER,
                        &DialogRequest {
                            request_id,
                            action: DialogAction::PickFolder,
                            value: &value,
                        },
                    );
                }
                OsCommand::FetchUrl => {
                    bus.publish_message(
                        OWNER,
                        &FetchRequest {
                            request_id,
                            action: FetchAction::Url,
                            value: &value,
                        },
                    );
                }
            },
            BusCommand::Ai {
                request_id,
                request,
            } => {
                bus.publish_message(
                    OWNER,
                    &AiRequest {
                        request_id,
                        request: &request,
                    },
                );
            }
            BusCommand::Deployment { request_id, action } => {
                bus.publish_message(OWNER, &DeploymentRequest { request_id, action });
            }
        }
    }
}

impl Handler for CommitsModule {
    fn handle(&mut self, envelope: &Envelope) {
        match envelope.topic.as_str() {
            Tick::TOPIC => {
                if !self.opened {
                    self.opened = true;
                    self.open_panel();
                }
                let (messages, commands) = self.core.tick();
                for json in messages {
                    self.send_json(&json);
                }
                for cmd in commands {
                    self.publish_bus_command(cmd);
                }
            }
            PageMessage::TOPIC => {
                if let Ok(msg) = PageMessage::decode(&envelope.payload) {
                    if msg.owner == OWNER && msg.panel == PANEL {
                        self.core.receive_page_json(msg.json);
                    }
                }
            }
            topic if topic == self.os_reply_topic => {
                if let Ok(res) = OsReply::decode(&envelope.payload) {
                    self.core
                        .receive_os_result(res.request_id, res.accepted, res.value, res.error);
                }
            }
            DeploymentResult::TOPIC => {
                if let Ok(res) = DeploymentResult::decode(&envelope.payload) {
                    self.core
                        .receive_install_result(res.request_id, res.outcome);
                }
            }
            AiResult::TOPIC => {
                if let Ok(res) = AiResult::decode(&envelope.payload) {
                    // Every caller's answers arrive on this topic.
                    if res.requester == OWNER {
                        self.core.receive_ai_result(res.request_id, res.result);
                    }
                }
            }
            Launched::TOPIC => {
                if let Ok(handoff) = Launched::decode(&envelope.payload) {
                    self.handoff_sequence = self.handoff_sequence.saturating_add(1);
                    let launch = LaunchData::from_args(
                        self.handoff_sequence,
                        handoff.args.into_iter().map(str::to_string),
                        Some(Path::new(handoff.cwd)),
                    );
                    self.core.receive_launch(launch);
                }
            }
            _ => {}
        }
    }
}

impl Module for CommitsModule {
    fn name(&self) -> &str {
        OWNER
    }

    fn init(&mut self, context: &mut ModuleContext) -> Result<(), String> {
        context.subscribe(Tick::TOPIC);
        context.subscribe(PageMessage::TOPIC);
        context.subscribe(&self.os_reply_topic);
        context.subscribe(DeploymentResult::TOPIC);
        context.subscribe(AiResult::TOPIC);
        context.subscribe(Launched::TOPIC);
        self.bus = context.get_service::<Bus>().cloned();
        self.registry = context.get_service::<Registry>().cloned();
        if self.bus.is_none() || self.registry.is_none() {
            return Err("CommitsModule requires Bus and Registry services".into());
        }
        self.logger.info(OWNER, "native Commits module initialized");
        Ok(())
    }

    fn shutdown(&mut self) {
        self.core.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subscribes_to_caller_private_os_reply_topic() {
        assert_eq!(os::reply_topic(OWNER), "os/commits/reply");
    }
}
