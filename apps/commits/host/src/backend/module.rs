//! The single native bones module for Commits, matching `dev-panel`'s `Dashboard` pattern.

use std::path::Path;

use bones_kernel::bus::{Bus, Envelope, Handler, Module, ModuleContext, Registry};
use bones_kernel::logging::Logger;
use bones_messages::ai::{Request as AiRequest, Result as AiResult};
use bones_messages::install::{Request as InstallRequest, Result as InstallResult};
use bones_messages::instance::Launched;
use bones_messages::os::{Request as OsRequest, Result as OsResult};
use bones_messages::tick::Tick;
use bones_messages::web::{
    self, Command as WebCommand, OpenPanel, PageMessage, PanelSource, SendJson,
};
use bones_messages::{DecodeMessage, EncodeMessage, Message};

use crate::launch::LaunchData;

use super::core::{BusCommand, CommitsCore};

const OWNER: &str = "commits";
const PANEL: &str = "main";

pub struct CommitsModule {
    core: CommitsCore,
    page: String,
    logger: Logger,
    bus: Option<Bus>,
    registry: Option<Registry>,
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
            } => {
                let payload = OsRequest {
                    request_id,
                    action,
                    value: &value,
                }
                .encode();
                bus.publish(Envelope {
                    topic: OsRequest::TOPIC.into(),
                    sender: OWNER.into(),
                    correlation: Some(u64::from(request_id)),
                    payload,
                });
            }
            BusCommand::Ai {
                request_id,
                request,
            } => {
                let payload = AiRequest {
                    request_id,
                    request: &request,
                }
                .encode();
                bus.publish(Envelope {
                    topic: AiRequest::TOPIC.into(),
                    sender: OWNER.into(),
                    correlation: Some(u64::from(request_id)),
                    payload,
                });
            }
            BusCommand::Install { request_id, action } => {
                let payload = InstallRequest { request_id, action }.encode();
                bus.publish(Envelope {
                    topic: InstallRequest::TOPIC.into(),
                    sender: OWNER.into(),
                    correlation: Some(u64::from(request_id)),
                    payload,
                });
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
            OsResult::TOPIC => {
                if let Ok(res) = OsResult::decode(&envelope.payload) {
                    self.core
                        .receive_os_result(res.request_id, res.accepted, res.value, res.error);
                }
            }
            InstallResult::TOPIC => {
                if let Ok(res) = InstallResult::decode(&envelope.payload) {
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
        context.subscribe(OsResult::TOPIC);
        context.subscribe(InstallResult::TOPIC);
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
