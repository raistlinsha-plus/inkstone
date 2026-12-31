//! Source-free answers keep the web restrictions of the originating space.
//! Only native conversation ownership and the accepted selection set this scope.
use super::{memory::ReadingMode, Selection, Started, WebAccess, GENERAL_OWNER};
use crate::{library, space_rules, AppState};
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

#[derive(Clone)]
pub(crate) struct WebScope {
    owner: String,
    turn: Option<String>,
    mode: Option<ReadingMode>,
}

impl WebScope {
    // Work has no conversation turn. Capture its initial workspace once.
    // A later switch must not broaden a request to read pasted links.
    pub(crate) fn for_explicit_links(state: &AppState) -> Result<Self, String> {
        let workspace = state.workspace.lock().map_err(|_| "暂时无法检查空间权限")?.clone();
        let owner = workspace.map_or_else(|| GENERAL_OWNER.to_owned(),
            |ws| super::workspace_id(&state.data_dir, &ws));
        Ok(Self { owner, turn: None, mode: None })
    }

    // Dropping a document for an ordinary answer must not override the
    // owner's original-only rule when following a pasted link.
    pub(crate) fn for_link(&self) -> Self {
        let mut scope = self.clone();
        if scope.mode != Some(ReadingMode::Grounded) {
            scope.mode = None;
        }
        scope
    }

    pub(super) fn new(
        workspace: &str, turn: Option<&str>, selection: Option<&Selection>, mode: Option<ReadingMode>,
    ) -> Self {
        let owner = if workspace == GENERAL_OWNER {
            match selection {
                Some(s) => s.project_id.as_deref()
                    .map_or_else(|| GENERAL_OWNER.to_owned(), |id| format!("managed:{id}")),
                None => String::new(), // Missing scope is not a source-free authorization.
            }
        } else {
            workspace.to_owned()
        };
        Self { owner, turn: turn.map(str::to_owned), mode }
    }

    pub(crate) fn for_turn(workspace: &str, started: Option<&Started>, mode: Option<ReadingMode>) -> Self {
        Self::new(workspace, started.map(|s| s.turn_id.as_str()), started.and_then(|s| s.sources.as_ref()), mode)
    }

    // Use the existing transaction during acceptance. Retrying or tightening a
    // rule while queued can only change the recorded ceiling in one direction.
    pub(super) fn restrict(&self, c: &Connection, access: WebAccess) -> Result<WebAccess, String> {
        let allowed = access == WebAccess::Auto && self.mode != Some(ReadingMode::Grounded)
            && !self.owner.is_empty()
            && (self.owner == GENERAL_OWNER || space_rules::read(c, &self.owner).is_ok_and(|s| {
                s.rules.allow_web && (self.mode.is_some() || s.rules.reading_mode != "grounded")
            }));
        if let Some(id) = &self.turn {
            if !allowed {
                c.execute("UPDATE turns SET web_access='local-only' WHERE id=? AND web_access='auto'", [id])
                    .map_err(super::err)?;
            }
            let stored: String = c.query_row("SELECT web_access FROM turns WHERE id=?", [id], |r| r.get(0))
                .map_err(super::err)?;
            return WebAccess::from_stored(&stored);
        }
        Ok(if allowed { WebAccess::Auto } else { WebAccess::LocalOnly })
    }

    /// A queued turn can outlive the visible space. Never substitute the new
    /// active space or create a missing database during this last-mile check.
    pub(crate) fn allows(&self, state: &AppState) -> bool {
        let data = &state.data_dir;
        let permission = || -> Option<WebAccess> {
            let mut allowed = true;
            if let Some(project) = self.owner.strip_prefix("managed:") {
                allowed = open_existing(&library::base(data).join("catalog.sqlite3"), false)
                    .is_some_and(|c| library::existing_project_root(&c, data, project).is_ok());
            } else if self.owner != GENERAL_OWNER {
                allowed = crate::workspace(state).is_ok_and(|ws|
                    ws.root.is_dir() && super::workspace_id(data, &ws) == self.owner);
            }
            let c = open_existing(&data.join("assistant.sqlite3"), true)?;
            self.restrict(&c, if allowed { WebAccess::Auto } else { WebAccess::LocalOnly }).ok()
        };
        permission() == Some(WebAccess::Auto)
    }
}

fn open_existing(path: &Path, writable: bool) -> Option<Connection> {
    if !path.symlink_metadata().ok()?.is_file() { return None; }
    let flags = if writable { OpenFlags::SQLITE_OPEN_READ_WRITE } else { OpenFlags::SQLITE_OPEN_READ_ONLY };
    Connection::open_with_flags(path, flags).ok()
}
