// Secure ADE desktop shell: hosts the security core in-process (M1) and exposes a small,
// typed command surface to the UI. The UI never sees the API key, tokens or raw audit lines.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use ade_core::audit::VerifyReport;
use ade_core::changes::Changes;
use ade_core::controls::{AnswerReq, ControlState, Effort, ModelCaps};
use ade_core::evidence::{Mode as RuleMode, Pin};
use ade_core::ledger::{ReliabilityRow, RulesView};
use ade_core::manifest::Check;
use ade_core::msg::Msg;
use ade_core::memory::{Memory, Project};
use ade_core::pipeline::{NewRun, Run, RunAction};
use ade_core::plan::{Plan, PlanState};
use ade_core::providers::Provider;
use ade_core::roles::Role;
use ade_core::runs::{Compare, InputsView, PatchView, Preflight, RuleMatch};
use ade_core::runtimes::{InstallPlan, Mode, RuntimeStatus};
use ade_core::worktree::PatchFilePage;
use ade_core::{
    default_worktrees_dir, AcpAgent, Core, CoreConfig, DefaultScope, DismissReason, DismissTarget, EvidencePreview, MemoryInput, NewTask, ProviderInfo, Status, TaskInfo,
    TaskPreview, UiEvent,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager, State, WebviewWindow};

struct App {
    core: Arc<Core>,
    privacy: AtomicBool,
}

#[tauri::command]
fn status(app: State<'_, App>) -> Status {
    app.core.status()
}

#[tauri::command]
fn list_tasks(app: State<'_, App>) -> Vec<TaskInfo> {
    app.core.list_tasks()
}

/// Off the window's thread: a task starts on the user's own Claude Code, which detection may read
/// again first, and probe once for a version the kit did not test (docs/runtime-spec.md §11.1, D30).
#[tauri::command(async)]
fn create_task(app: State<'_, App>, req: NewTask) -> Result<TaskInfo, String> {
    app.core.create_task(req)
}

/// What `create_task` would make of a request's runtime, without starting anything (docs/runtime-spec.md §8.2): the
/// composer's send button and the reason beside the picker. Off the window's thread for the same reasons.
#[tauri::command(async)]
fn preview_task(app: State<'_, App>, req: NewTask) -> TaskPreview {
    app.core.preview_task(req)
}

#[tauri::command]
fn send_message(app: State<'_, App>, task_id: String, text: String) -> Result<(), String> {
    app.core.send_message(&task_id, &text)
}

/// `remember`: a workflow approval allowed for the rest of the task (「本任务内都允许」); refused on
/// any other approval, which then stays waiting.
#[tauri::command]
fn respond_permission(app: State<'_, App>, task_id: String, request_id: String, allow: bool, remember: Option<bool>) -> Result<(), String> {
    app.core.respond_permission_with(&task_id, &request_id, allow, remember.unwrap_or(false))
}

// The mid-task controls (docs/controls-spec.md §3.3). Each waits for the agent process's answer
// (up to 15 s, a model switch up to 120 s): off the main thread. A refusal is the core's message
// object ({code, args}).

#[tauri::command(async)]
fn set_task_effort(app: State<'_, App>, task_id: String, effort: Option<Effort>) -> Result<ControlState, Msg> {
    app.core.set_task_effort(&task_id, effort)
}

#[tauri::command(async)]
fn set_task_fast(app: State<'_, App>, task_id: String, on: bool) -> Result<ControlState, Msg> {
    app.core.set_task_fast(&task_id, on)
}

#[tauri::command(async)]
fn set_task_ultracode(app: State<'_, App>, task_id: String, on: bool) -> Result<ControlState, Msg> {
    app.core.set_task_ultracode(&task_id, on)
}

#[tauri::command(async)]
fn revoke_workflows(app: State<'_, App>, task_id: String) -> Result<ControlState, Msg> {
    app.core.revoke_workflows(&task_id)
}

#[tauri::command(async)]
fn set_task_model(app: State<'_, App>, task_id: String, model: String) -> Result<ControlState, Msg> {
    app.core.set_task_model(&task_id, &model)
}

#[tauri::command(async)]
fn interrupt_task(app: State<'_, App>, task_id: String) -> Result<(), Msg> {
    app.core.interrupt_task(&task_id)
}

// Evidence over claims (docs/anti-laziness-spec.md §3.3): a plain task's stop gate, one-line wrappers.

#[tauri::command(async)]
fn skip_stop_checks(app: State<'_, App>, task_id: String) -> Result<(), Msg> {
    app.core.skip_stop_checks(&task_id)
}

#[tauri::command(async)]
fn release_push(app: State<'_, App>, task_id: String) -> Result<(), Msg> {
    app.core.release_push(&task_id)
}

#[tauri::command(async)]
fn evidence_check_now(app: State<'_, App>, task_id: String) -> Result<(), Msg> {
    app.core.evidence_check_now(&task_id)
}

#[tauri::command(async)]
fn evidence_check_project(app: State<'_, App>, project_id: String) -> Result<(), Msg> {
    app.core.evidence_check_project(&project_id)
}

#[tauri::command(async)]
fn evidence_preview(app: State<'_, App>, project_id: String, text: Option<String>, runtime: Option<String>) -> Result<EvidencePreview, Msg> {
    app.core.evidence_preview(&project_id, text.as_deref(), runtime.as_deref())
}

#[tauri::command(async)]
fn send_evidence_back(app: State<'_, App>, task_id: String, note: Option<String>, rejected: bool) -> Result<(), Msg> {
    app.core.send_evidence_back(&task_id, note.as_deref(), rejected)
}

#[tauri::command(async)]
fn dismiss_evidence(app: State<'_, App>, scope: String, id: String, target: DismissTarget, reason: DismissReason) -> Result<(), Msg> {
    app.core.dismiss_evidence(&scope, &id, target, reason)
}

#[tauri::command(async)]
fn set_scaffold(app: State<'_, App>, task_id: String, on: bool) -> Result<(), Msg> {
    app.core.set_scaffold(&task_id, on)
}

// Reliability and rules (docs/anti-laziness-spec.md §3.3, M6.4): the ledger's figures per runtime and model, the pins, and
// the rules page. They read and write the data folder: off the window's thread.

#[tauri::command(async)]
fn model_reliability(app: State<'_, App>, project: Option<String>) -> Vec<ReliabilityRow> {
    app.core.model_reliability(project.as_deref())
}

#[tauri::command(async)]
fn set_model_strictness(app: State<'_, App>, runtime: String, provider: String, model: String, pin: Pin) -> Result<(), Msg> {
    app.core.set_model_strictness(&runtime, &provider, &model, pin)
}

#[tauri::command(async)]
fn evidence_rules(app: State<'_, App>) -> RulesView {
    app.core.evidence_rules()
}

#[tauri::command(async)]
fn save_evidence_rules(app: State<'_, App>, overlay: serde_json::Value) -> Result<RulesView, Msg> {
    app.core.save_evidence_rules(overlay)
}

#[tauri::command(async)]
fn set_rule_mode(app: State<'_, App>, rule: String, project: Option<String>, mode: RuleMode) -> Result<(), Msg> {
    app.core.set_rule_mode(&rule, project.as_deref(), mode)
}

#[tauri::command(async)]
fn reveal_evidence_rules(app: State<'_, App>) -> Result<(), Msg> {
    app.core.reveal_evidence_rules()
}

#[tauri::command(async)]
fn stop_subtask(app: State<'_, App>, task_id: String, sub: String) -> Result<(), Msg> {
    app.core.stop_subtask(&task_id, &sub)
}

#[tauri::command(async)]
fn refresh_context(app: State<'_, App>, task_id: String) -> Result<(), Msg> {
    app.core.refresh_context(&task_id)
}

#[tauri::command(async)]
fn answer_question(app: State<'_, App>, task_id: String, request_id: String, answers: Vec<AnswerReq>) -> Result<(), Msg> {
    app.core.answer_question(&task_id, &request_id, answers)
}

#[tauri::command(async)]
fn decline_question(app: State<'_, App>, task_id: String, request_id: String) -> Result<(), Msg> {
    app.core.decline_question(&task_id, &request_id)
}

/// Lists and reads the task folder's changed and untracked files: off the main thread (GW-14).
/// The core function holds no lock of its own while git runs (it takes the task, then only
/// reads, with git's optional index locks off), so calls may overlap.
#[tauri::command(async)]
fn task_changes(app: State<'_, App>, task_id: String) -> Result<Changes, String> {
    app.core.task_changes(&task_id)
}

#[tauri::command]
fn reveal_worktree(app: State<'_, App>, task_id: String) -> Result<(), String> {
    app.core.reveal_worktree(&task_id)
}

#[tauri::command]
fn stop_task(app: State<'_, App>, task_id: String) -> Result<(), String> {
    app.core.stop_task(&task_id)
}

#[tauri::command]
fn list_providers(app: State<'_, App>) -> Vec<ProviderInfo> {
    app.core.list_providers()
}

// save_provider, delete_provider, set_provider_key, clear_provider_key and decide_plan must stay
// synchronous: plain `#[tauri::command]`, never `(async)` (X-B). Tauri runs such commands one at
// a time on the main thread, and the core relies on that, with no lock of its own around these
// steps. The key rule: a key never follows its provider to another address. set_provider_key
// reads the provider, then stores the key and installs the route; save_provider may change
// where that provider sends requests and delete its key. Interleaved on two threads, a key typed
// for one address could be stored, and routed, for another. decide_plan checks that a proposal
// still fits the plan its planner read, then replaces the plan: a save_plan between the two would
// be overwritten unseen.

/// Synchronous on purpose (see above): it may change the provider's address and delete its key.
#[tauri::command]
fn save_provider(app: State<'_, App>, provider: Provider) -> Result<ProviderInfo, String> {
    app.core.save_provider(provider)
}

/// Synchronous on purpose (see above): it deletes the provider's key with the provider.
#[tauri::command]
fn delete_provider(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.delete_provider(&id)
}

/// The key goes straight into DPAPI storage; it is never returned to the UI. Synchronous on
/// purpose (see above): the key must be stored for the provider as it is now.
#[tauri::command]
fn set_provider_key(app: State<'_, App>, id: String, key: String) -> Result<(), String> {
    app.core.set_provider_key(&id, &key)
}

/// Synchronous on purpose (see above): it changes the provider's key and route.
#[tauri::command]
fn clear_provider_key(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.clear_provider_key(&id)
}

/// Network call (up to ~20 s): runs off the main thread.
#[tauri::command(async)]
fn provider_models(app: State<'_, App>, id: String) -> Result<Vec<String>, String> {
    app.core.provider_models(&id)
}

/// What a model on a provider can be asked for (effort levels, thinking, fast mode, ultracode,
/// price): the composer's controls. Read from memory only. An error is the core's message object.
#[tauri::command]
fn model_caps(app: State<'_, App>, provider: String, model: String) -> Result<ModelCaps, Msg> {
    app.core.model_caps(&provider, &model)
}

#[tauri::command]
fn list_projects(app: State<'_, App>) -> Vec<Project> {
    app.core.list_projects()
}

#[tauri::command]
fn save_project(app: State<'_, App>, project: Project) -> Result<Project, String> {
    app.core.save_project(project)
}

/// Forgets the project and its memory in Secure ADE; the folder itself is not touched.
#[tauri::command]
fn delete_project(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.delete_project(&id)
}

#[tauri::command]
fn suggest_checks(app: State<'_, App>, root: String) -> Result<Vec<Check>, String> {
    app.core.suggest_checks(&root)
}

#[tauri::command]
fn list_memories(app: State<'_, App>) -> Vec<Memory> {
    app.core.list_memories()
}

#[tauri::command]
fn save_memory(app: State<'_, App>, input: MemoryInput) -> Result<Memory, String> {
    app.core.save_memory(input)
}

#[tauri::command]
fn decide_memory(app: State<'_, App>, id: String, approve: bool, text: Option<String>) -> Result<Memory, String> {
    app.core.decide_memory(&id, approve, text)
}

#[tauri::command]
fn reconfirm_memory(app: State<'_, App>, id: String) -> Result<Memory, String> {
    app.core.reconfirm_memory(&id)
}

/// The user read a handoff's agent words: from now on later tasks may see them (CONF-11).
#[tauri::command]
fn confirm_handoff(app: State<'_, App>, id: String) -> Result<Memory, String> {
    app.core.confirm_handoff(&id)
}

#[tauri::command]
fn delete_memory(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.delete_memory(&id)
}

#[tauri::command]
fn list_roles(app: State<'_, App>) -> Vec<Role> {
    app.core.list_roles()
}

#[tauri::command]
fn save_role(app: State<'_, App>, role: Role) -> Result<Role, String> {
    app.core.save_role(role)
}

#[tauri::command]
fn delete_role(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.delete_role(&id)
}

#[tauri::command]
fn list_plans(app: State<'_, App>) -> Vec<PlanState> {
    app.core.list_plans()
}

#[tauri::command]
fn save_plan(app: State<'_, App>, project: String, plan: Option<Plan>) -> Result<PlanState, String> {
    app.core.save_plan(&project, plan)
}

/// Synchronous on purpose (see save_provider): it checks the proposal against the plan, then
/// replaces the plan, and nothing may change the plan in between.
#[tauri::command]
fn decide_plan(app: State<'_, App>, project: String, proposal: String, approve: bool, start: Option<String>, overwrite: Option<bool>) -> Result<PlanState, String> {
    app.core.decide_plan(&project, &proposal, approve, start, overwrite.unwrap_or(false))
}

#[tauri::command]
fn run_gate(app: State<'_, App>, project: String, phase: String) -> Result<(), String> {
    app.core.run_gate(&project, &phase)
}

#[tauri::command]
fn pass_gate(app: State<'_, App>, project: String, phase: String, force: bool) -> Result<PlanState, String> {
    app.core.pass_gate(&project, &phase, force)
}

// Pipelines (docs/pipeline-spec.md §3.2). Everything that runs git or waits on a project's
// repository lock runs off the main thread, so the window stays responsive while the composer
// asks for a preflight on every option change.

/// The composer's preview and the refusals: the same check start_run repeats.
#[tauri::command(async)]
fn preflight_run(app: State<'_, App>, req: NewRun) -> Result<Preflight, String> {
    Ok(app.core.preflight_run(&req))
}

/// One run, or two for best-of-2; each prepares its worktree in the background.
#[tauri::command(async)]
fn start_run(app: State<'_, App>, req: NewRun) -> Result<Vec<Run>, String> {
    app.core.start_run(req)
}

#[tauri::command]
fn list_runs(app: State<'_, App>) -> Vec<Run> {
    app.core.list_runs()
}

/// The user's decision; the core checks the environment and the run's state, and refuses
/// with a sentence.
#[tauri::command(async)]
fn run_action(app: State<'_, App>, run_id: String, action: RunAction) -> Result<Run, String> {
    app.core.run_action(&run_id, action)
}

/// The stored patch the user decides on (what Apply applies, by its sha256).
#[tauri::command(async)]
fn run_patch(app: State<'_, App>, run_id: String) -> Result<PatchView, String> {
    app.core.run_patch(&run_id)
}

/// One page of one file of that patch, cut from the bytes its sha256 names (a file whose diff
/// does not fit the first view).
#[tauri::command(async)]
fn run_patch_file(app: State<'_, App>, run_id: String, patch_sha256: String, path: String, page: u32) -> Result<PatchFilePage, String> {
    app.core.run_patch_file(&run_id, &patch_sha256, &path, page)
}

/// The exact text one stage was handed (the handoff packet), checked against its sha256.
#[tauri::command(async)]
fn run_inputs(app: State<'_, App>, run_id: String, attempt: u32) -> Result<InputsView, String> {
    app.core.run_inputs(&run_id, attempt)
}

/// GP-11: how many files of the project each path rule matches now (the role and phase editors
/// show it under each rule). Reads the repository: off the window's thread.
#[tauri::command(async)]
fn rule_matches(app: State<'_, App>, project_id: String, rules: Vec<String>) -> Result<Vec<RuleMatch>, String> {
    app.core.rule_matches(&project_id, rules)
}

/// Best-of-2: both lanes of a group side by side (core facts, no ranking), the files each
/// changed, and for `path` the difference between the two heads.
#[tauri::command(async)]
fn compare_runs(app: State<'_, App>, a: String, b: String, path: Option<String>) -> Result<Compare, String> {
    app.core.compare_runs(&a, &b, path)
}

#[tauri::command]
fn reveal_run(app: State<'_, App>, run_id: String) -> Result<(), String> {
    app.core.reveal_run(&run_id)
}

/// The folder of a run whose record did not load at start (P0-11; Status.unloaded_runs).
#[tauri::command]
fn reveal_unloaded_run(app: State<'_, App>, id: String) -> Result<(), String> {
    app.core.reveal_unloaded_run(&id)
}

// The agent runtimes (docs/runtime-spec.md §11.2, §11.3). A refusal is the core's message object
// ({code, args}). Detection reads files and may run a program's version read, the check runs the
// doctor's probe, a plan reads the machine: off the window's thread.

#[tauri::command(async)]
fn list_runtimes(app: State<'_, App>) -> Vec<RuntimeStatus> {
    app.core.list_runtimes()
}

#[tauri::command]
fn list_runtime_problems(app: State<'_, App>) -> Vec<Msg> {
    app.core.list_runtime_problems()
}

#[tauri::command(async)]
fn check_runtime(app: State<'_, App>, id: String) -> Result<RuntimeStatus, Msg> {
    app.core.check_runtime(&id)
}

/// The program the user picked: the new status comes as the `runtimes` event.
#[tauri::command(async)]
fn choose_runtime_path(app: State<'_, App>, id: String, exe: String) -> Result<(), Msg> {
    app.core.choose_runtime_path(&id, &exe)
}

/// `owner` names the project or role of those scopes (MR.6); the app's default has none.
#[tauri::command]
fn set_default_runtime(app: State<'_, App>, scope: DefaultScope, owner: Option<String>, id: Option<String>, auth: Option<Mode>) -> Result<(), Msg> {
    app.core.set_default_runtime(scope, owner.as_deref(), id.as_deref(), auth)
}

#[tauri::command(async)]
fn import_runtime(app: State<'_, App>, path: String) -> Result<RuntimeStatus, Msg> {
    app.core.import_runtime(&path)
}

#[tauri::command(async)]
fn remove_runtime(app: State<'_, App>, id: String) -> Result<(), Msg> {
    app.core.remove_runtime(&id)
}

#[tauri::command]
fn list_acp_agents(app: State<'_, App>) -> Vec<AcpAgent> {
    app.core.list_acp_agents()
}

#[tauri::command]
fn add_acp_agent(app: State<'_, App>, registry_id: String) -> Result<RuntimeStatus, Msg> {
    app.core.add_acp_agent(&registry_id)
}

/// The action of a task's `runtime.host_refused` notice (R1, docs/runtime-spec.md §7.2): the host joins a user entry's
/// own-login hosts, an audited write of its file.
#[tauri::command(async)]
fn add_own_login_host(app: State<'_, App>, runtime: String, host: String) -> Result<RuntimeStatus, Msg> {
    app.core.add_own_login_host(&runtime, &host)
}

/// The program in Explorer: the window has no opener of its own (F35).
#[tauri::command]
fn reveal_runtime(app: State<'_, App>, id: String) -> Result<(), Msg> {
    app.core.reveal_runtime(&id)
}

/// A method's install guide, or the entry's docs, in the user's browser (https only, §4.2).
#[tauri::command]
fn open_runtime_docs(app: State<'_, App>, id: String, method: Option<String>) -> Result<(), Msg> {
    app.core.open_runtime_docs(&id, method.as_deref())
}

#[tauri::command(async)]
fn install_plan(app: State<'_, App>, id: String) -> Result<InstallPlan, Msg> {
    app.core.install_plan(&id)
}

#[tauri::command(async)]
fn update_plan(app: State<'_, App>, id: String) -> Result<InstallPlan, Msg> {
    app.core.runtime_update_plan(&id)
}

#[tauri::command(async)]
fn login_plan(app: State<'_, App>, id: String, provider: Option<String>) -> Result<InstallPlan, Msg> {
    app.core.login_plan(&id, provider)
}

#[tauri::command(async)]
fn setup_plan(app: State<'_, App>, id: String, setup: String) -> Result<InstallPlan, Msg> {
    app.core.setup_plan(&id, setup)
}

/// Runs only the command the window showed (its sha256); `done_line` is the console's last line.
#[tauri::command(async)]
fn run_install(app: State<'_, App>, id: String, method: String, sha256: String, done_line: String) -> Result<(), Msg> {
    app.core.run_install(&id, &method, &sha256, &done_line)
}

#[tauri::command(async)]
fn run_update(app: State<'_, App>, id: String, sha256: String, done_line: String) -> Result<(), Msg> {
    app.core.run_update(&id, &sha256, &done_line)
}

#[tauri::command(async)]
fn run_login(app: State<'_, App>, id: String, provider: Option<String>, sha256: String, done_line: String) -> Result<(), Msg> {
    app.core.run_login(&id, provider, &sha256, &done_line)
}

#[tauri::command(async)]
fn run_setup(app: State<'_, App>, id: String, setup: String, sha256: String, done_line: String) -> Result<(), Msg> {
    app.core.run_setup(&id, setup, &sha256, &done_line)
}

#[tauri::command]
fn verify_audit(app: State<'_, App>) -> Result<VerifyReport, String> {
    app.core.verify_audit()
}

/// Privacy mode: exclude the window from screenshots, screen recording and screen sharing
/// (threat model: screen-capture malware, accidental sharing).
#[tauri::command]
fn set_privacy(app: State<'_, App>, window: WebviewWindow, on: bool) -> Result<bool, String> {
    set_capture_exclusion(&window, on)?;
    app.privacy.store(on, Ordering::SeqCst);
    Ok(on)
}

#[tauri::command]
fn privacy(app: State<'_, App>) -> bool {
    app.privacy.load(Ordering::SeqCst)
}

#[cfg(windows)]
fn set_capture_exclusion(window: &WebviewWindow, on: bool) -> Result<bool, String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let ok = unsafe { SetWindowDisplayAffinity(hwnd.0 as _, if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE }) };
    if ok == 0 {
        return Err(format!("SetWindowDisplayAffinity failed: {}", std::io::Error::last_os_error()));
    }
    Ok(on)
}

#[cfg(not(windows))]
fn set_capture_exclusion(_: &WebviewWindow, _: bool) -> Result<bool, String> {
    Err("privacy mode is only implemented on Windows".into())
}

/// The folder of the agent adapters (docs/runtime-spec.md §3.1, `{adapters}`): `ADE_ADAPTERS`, else the tree's
/// `adapters/` (the installer's resource folder comes with P0-04, §11.6).
fn adapters_path() -> PathBuf {
    std::env::var_os("ADE_ADAPTERS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../adapters")))
}

/// Debug builds only: the variable `ADE_DATA_DIR` replaces the data folder, so a test of the
/// real window (a scratch folder, a fake model service) writes no projects, tasks or audit
/// entries into the owner's data. Returns the folder and the variable that named it. The
/// value must be a full path; set but unusable is an error, never a silent return to the real
/// data.
#[cfg(debug_assertions)]
fn data_dir_override() -> Result<Option<(PathBuf, String)>, String> {
    const VAR: &str = "ADE_DATA_DIR";
    match std::env::var_os(VAR).map(PathBuf::from) {
        None => Ok(None),
        Some(p) if p.is_absolute() => Ok(Some((p, VAR.to_string()))),
        Some(p) => Err(format!("{VAR} must be a full path, not \"{}\"", p.display())),
    }
}

/// A release build never reads the variable (its name is not even in the binary): the data
/// folder is always the app's own.
#[cfg(not(debug_assertions))]
fn data_dir_override() -> Result<Option<(PathBuf, String)>, String> {
    Ok(None)
}

/// The window's own profile (WebView2 keeps its cache, local storage and cookies in
/// `<data folder>\EBWebView`) follows a scratch data folder: WebView2 takes its folder from
/// this variable. A folder the caller chose for it stays. Before the window exists.
#[cfg(debug_assertions)]
fn scratch_window_profile() {
    const VAR: &str = "WEBVIEW2_USER_DATA_FOLDER";
    if let Ok(Some((dir, _))) = data_dir_override() {
        if std::env::var_os(VAR).is_none() {
            std::env::set_var(VAR, dir);
        }
    }
}

#[cfg(not(debug_assertions))]
fn scratch_window_profile() {}

/// What the user reads when the app cannot start: the reason, and the data folder it was
/// starting on when it knows it (P0-01).
fn start_failure_text(why: &str, data_dir: Option<&Path>) -> String {
    match data_dir {
        Some(dir) => format!("Secure ADE 没能启动。\n\n{why}\n\n数据文件夹：{}", dir.display()),
        None => format!("Secure ADE 没能启动。\n\n{why}"),
    }
}

/// The app cannot start: says why in a system dialog (a release build has no console, and a
/// failed setup would otherwise end in a panic nobody sees), then exits with code 1 (P0-01).
/// Another Secure ADE on the same data folder is one such reason (the core's own sentence).
fn fail_start(why: &str, data_dir: Option<&Path>) -> ! {
    let text = start_failure_text(why, data_dir);
    eprintln!("{text}");
    note_start_failure(&text, data_dir);
    show_error(&text);
    // Another Secure ADE holds the data folder (RUNS-01): after the dialog, its window comes to
    // the front, so the user lands where their work is. Only a live Secure ADE that wrote the
    // lock file is looked for: a file some other program holds open names nobody to focus.
    if let Some(pid) = data_dir.and_then(ade_core::lock_holder) {
        if pid != std::process::id() {
            focus_process_window(pid);
        }
    }
    std::process::exit(1)
}

/// Where a start that failed is written down, so there is a file to send (P0-01):
/// `<data folder>\logs\startup.log`, or the temporary folder before the data folder is known.
fn startup_log(data_dir: Option<&Path>) -> PathBuf {
    match data_dir {
        Some(d) => d.join("logs").join("startup.log"),
        None => std::env::temp_dir().join("secure-ade-startup.log"),
    }
}

/// One line per failed start: the time (ms since 1970) and the text the dialog shows.
fn note_start_failure(text: &str, data_dir: Option<&Path>) {
    use std::io::Write;
    let path = startup_log(data_dir);
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let line = format!("{ms} {}\n", text.replace(['\r', '\n'], " | "));
    let _ = path.parent().map(std::fs::create_dir_all);
    let _ = std::fs::OpenOptions::new().create(true).append(true).open(&path).and_then(|mut f| f.write_all(line.as_bytes()));
}

/// Set once the core runs and the window shows: a panic before that is a start that failed.
static STARTED: AtomicBool = AtomicBool::new(false);

/// The class of the app's main window, as tauri.conf.json names it (`windowClassname`): what a
/// second start looks for to bring the first one to the front (RUNS-01). The first visible window
/// of that process is not it: Tao keeps a visible window of no size for its own events, and a
/// debug build has a console window. Both were picked before, and the main window stayed where it was.
const MAIN_WINDOW_CLASS: &str = "SecureADE.Main";

/// The visible top-level window of process `pid` whose class is `class`.
#[cfg(windows)]
fn window_of(pid: u32, class: &str) -> Option<windows_sys::Win32::Foundation::HWND> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible};
    struct Find {
        pid: u32,
        class: Vec<u16>,
        found: HWND,
    }
    unsafe extern "system" fn each(w: HWND, l: LPARAM) -> BOOL {
        let f = &mut *(l as *mut Find);
        let mut owner = 0u32;
        GetWindowThreadProcessId(w, &mut owner);
        if owner != f.pid || IsWindowVisible(w) == 0 {
            return 1;
        }
        let mut name = [0u16; 256];
        let n = GetClassNameW(w, name.as_mut_ptr(), name.len() as i32);
        if name[..n.max(0) as usize] == f.class[..] {
            f.found = w;
            return 0;
        }
        1
    }
    let mut f = Find { pid, class: class.encode_utf16().collect(), found: std::ptr::null_mut() };
    unsafe { EnumWindows(Some(each), &mut f as *mut Find as LPARAM) };
    (!f.found.is_null()).then_some(f.found)
}

/// Brings the main window of process `pid` to the front (restored when it was minimized). A
/// process with no such window (ade-headless) is left as it is.
#[cfg(windows)]
fn focus_process_window(pid: u32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE};
    if let Some(w) = window_of(pid, MAIN_WINDOW_CLASS) {
        unsafe {
            if IsIconic(w) != 0 {
                ShowWindow(w, SW_RESTORE);
            }
            SetForegroundWindow(w);
        }
    }
}

#[cfg(not(windows))]
fn focus_process_window(_: u32) {}

#[cfg(windows)]
fn show_error(text: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (body, title) = (wide(text), wide("Secure ADE"));
    unsafe { MessageBoxW(std::ptr::null_mut(), body.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR) };
}

#[cfg(not(windows))]
fn show_error(_: &str) {}

/// Where the first window goes so that all of it is inside the work area of its screen (the
/// screen less the taskbar), SM-10: its outer size cut to the work area, centred in it.
/// `area` is (x, y, width, height), `outer` the window's outer size, all in physical pixels.
/// Returns the outer size and the position.
fn fit_in(area: (i32, i32, u32, u32), outer: (u32, u32)) -> ((u32, u32), (i32, i32)) {
    let (x, y, w, h) = area;
    let size = (outer.0.min(w), outer.1.min(h));
    let at = |start: i32, room: u32, used: u32| start + ((room - used) / 2) as i32;
    (size, (at(x, w, size.0), at(y, h, size.1)))
}

/// SM-10: the window's configured size (1440x900) can be larger than a screen's work area; on
/// a 1440x900 screen its bottom edge was under the taskbar. Shrunk to fit and centred, on the
/// screen it opens on.
fn fit_to_work_area(w: &WebviewWindow) {
    let (Ok(Some(m)), Ok(outer), Ok(inner)) = (w.current_monitor(), w.outer_size(), w.inner_size()) else { return };
    let a = m.work_area();
    let ((ow, oh), (x, y)) = fit_in((a.position.x, a.position.y, a.size.width, a.size.height), (outer.width, outer.height));
    // set_size sets the inner size: keep the frame the window has around it.
    let (fw, fh) = (outer.width.saturating_sub(inner.width), outer.height.saturating_sub(inner.height));
    if (ow, oh) != (outer.width, outer.height) {
        let _ = w.set_size(tauri::PhysicalSize::new(ow.saturating_sub(fw), oh.saturating_sub(fh)));
    }
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
}

fn main() {
    // A panic while starting (a release build has no console) is said in a dialog and written down,
    // like any other start that failed (P0-01); after the start the usual report stands.
    let usual = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if STARTED.load(Ordering::SeqCst) {
            usual(info);
            return;
        }
        let text = start_failure_text(&format!("启动时出了一个内部错误：{info}"), None);
        eprintln!("{text}");
        note_start_failure(&text, None);
        show_error(&text);
    }));
    // The window needs the WebView2 runtime: without it the start would fail with no word.
    if let Err(e) = tauri::webview_version() {
        fail_start(&format!("这台电脑上没有可用的 WebView2 运行时，Secure ADE 的窗口要用它：{e}。请先安装 Microsoft Edge WebView2 Runtime，再打开 Secure ADE。"), None);
    }
    scratch_window_profile();
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let (data_dir, overridden) = match data_dir_override() {
                Ok(Some((dir, var))) => (dir, Some(var)),
                Ok(None) => match app.path().app_local_data_dir() {
                    Ok(dir) => (dir, None),
                    Err(e) => fail_start(&format!("找不到应用自己的数据文件夹：{e}"), None),
                },
                Err(e) => fail_start(&e, None),
            };
            // Run worktrees live beside the data dir (`<data_dir>-worktrees`), never inside it;
            // named here so the app's choice is visible, computed by the core so the app and
            // ade-headless cannot drift apart.
            let worktrees_dir = default_worktrees_dir(&data_dir);
            let handle = app.handle().clone();
            let emit = Arc::new(move |ev: UiEvent| {
                let _ = handle.emit("ade", &ev);
            });
            let core = match Core::start(
                CoreConfig {
                    data_dir: data_dir.clone(),
                    node: std::env::var_os("ADE_NODE").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("node")),
                    adapters_dir: adapters_path(),
                    anthropic_base_url: None,
                    worktrees_dir: Some(worktrees_dir),
                    // Recorded in the audit log's `app_start`.
                    data_dir_override: overridden,
                },
                emit,
            ) {
                Ok(core) => core,
                // Another Secure ADE holds the folder, the audit log cannot be read, the
                // gateway cannot listen: the core's own sentence says which.
                Err(e) => fail_start(&e, Some(&data_dir)),
            };
            // Privacy mode is on by default; ADE_PRIVACY=0 turns it off (development screenshots).
            let wanted = std::env::var("ADE_PRIVACY").map(|v| v != "0").unwrap_or(true);
            let on = match app.get_webview_window("main") {
                Some(w) => {
                    fit_to_work_area(&w);
                    set_capture_exclusion(&w, wanted).unwrap_or(false)
                }
                None => false,
            };
            app.manage(App { core, privacy: AtomicBool::new(on) });
            // The window opens hidden (tauri.conf.json) and is shown only now that the core runs:
            // an app that cannot start shows its dialog alone, never a page with nothing behind it.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
            STARTED.store(true, Ordering::SeqCst);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status,
            list_providers,
            save_provider,
            delete_provider,
            set_provider_key,
            clear_provider_key,
            provider_models,
            model_caps,
            list_projects,
            save_project,
            delete_project,
            suggest_checks,
            list_memories,
            save_memory,
            decide_memory,
            reconfirm_memory,
            confirm_handoff,
            delete_memory,
            list_roles,
            save_role,
            delete_role,
            list_plans,
            save_plan,
            decide_plan,
            run_gate,
            pass_gate,
            list_tasks,
            create_task,
            preview_task,
            send_message,
            respond_permission,
            set_task_effort,
            set_task_fast,
            set_task_ultracode,
            revoke_workflows,
            set_task_model,
            interrupt_task,
            skip_stop_checks,
            release_push,
            evidence_check_now,
            evidence_check_project,
            evidence_preview,
            send_evidence_back,
            dismiss_evidence,
            set_scaffold,
            model_reliability,
            set_model_strictness,
            evidence_rules,
            save_evidence_rules,
            set_rule_mode,
            reveal_evidence_rules,
            stop_subtask,
            refresh_context,
            answer_question,
            decline_question,
            stop_task,
            task_changes,
            reveal_worktree,
            preflight_run,
            start_run,
            list_runs,
            run_action,
            run_patch,
            run_patch_file,
            run_inputs,
            compare_runs,
            rule_matches,
            reveal_run,
            reveal_unloaded_run,
            list_runtimes,
            list_runtime_problems,
            check_runtime,
            choose_runtime_path,
            set_default_runtime,
            import_runtime,
            remove_runtime,
            list_acp_agents,
            add_acp_agent,
            add_own_login_host,
            reveal_runtime,
            open_runtime_docs,
            install_plan,
            update_plan,
            login_plan,
            setup_plan,
            run_install,
            run_update,
            run_login,
            run_setup,
            verify_audit,
            set_privacy,
            privacy
        ])
        .run(tauri::generate_context!());
    // The window could not be made (WebView2 missing or broken, for one): said, not a panic.
    if let Err(e) = built {
        fail_start(&format!("窗口没能打开：{e}"), None);
    }
}

#[cfg(all(test, debug_assertions))]
mod tests {
    use super::*;

    /// RUNS-01: a second start brings the first one's main window to the front, found by its
    /// class, not the first visible window of that process. Here a window of the class looked for
    /// lies behind one of another class, as the app's main window can lie behind Tao's own event
    /// window (visible, no size) or a debug build's console. Both are off screen, take no focus and
    /// have no taskbar button. The app's window carries the class looked for.
    #[cfg(windows)]
    #[test]
    fn a_second_start_finds_the_main_window_by_its_class() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP, WS_VISIBLE};
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let make = |class: &str| {
            let (class, title) = (wide(class), wide(""));
            unsafe {
                CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, class.as_ptr(), title.as_ptr(), WS_POPUP | WS_VISIBLE, -32000, -32000, 0, 0,
                    std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null())
            }
        };
        let main = make("Static");
        let front = make("Button");
        assert!(!main.is_null() && !front.is_null());
        let pid = std::process::id();
        let found = (window_of(pid, "Static"), window_of(pid, "Button"), window_of(pid, "SecureADE.Nothing"));
        unsafe {
            DestroyWindow(front);
            DestroyWindow(main);
        }
        assert_eq!(found, (Some(main), Some(front), None));
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["windows"][0]["label"], "main");
        assert_eq!(conf["app"]["windows"][0]["windowClassname"], MAIN_WINDOW_CLASS);
    }

    /// SM-10: on a 1440x900 screen with a 40 px taskbar, the 1456x908 window (its outer size
    /// there) is cut to the work area and placed inside it; a window that fits is only centred.
    #[test]
    fn the_first_window_fits_the_work_area_of_its_screen() {
        assert_eq!(fit_in((0, 0, 1440, 860), (1456, 908)), ((1440, 860), (0, 0)));
        assert_eq!(fit_in((0, 0, 1920, 1040), (1456, 908)), ((1456, 908), (232, 66)));
        // A second screen to the left, taskbar on top: inside that screen's area.
        assert_eq!(fit_in((-1440, 40, 1440, 860), (1456, 908)), ((1440, 860), (-1440, 40)));
        for (area, outer) in [((0, 0, 1366, 728), (1456, 908)), ((100, 0, 1280, 680), (1300, 700)), ((0, 0, 3840, 2120), (2912, 1816))] {
            let ((w, h), (x, y)) = fit_in(area, outer);
            assert!(x >= area.0 && y >= area.1 && x + w as i32 <= area.0 + area.2 as i32 && y + h as i32 <= area.1 + area.3 as i32, "{area:?} {outer:?}");
        }
    }

    /// P0-01: a start that failed is written down where the user can find it and send it: in the
    /// data folder when it is known, else in the temporary folder; one line per failure.
    #[test]
    fn a_failed_start_is_written_down() {
        let dir = std::env::temp_dir().join(format!("ade-startlog-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(startup_log(Some(&dir)), dir.join("logs").join("startup.log"));
        assert_eq!(startup_log(None), std::env::temp_dir().join("secure-ade-startup.log"));
        note_start_failure("Secure ADE 没能启动。\n\n数据文件夹 X 已经有一个 Secure ADE 在用。", Some(&dir));
        note_start_failure("second", Some(&dir));
        let text = std::fs::read_to_string(dir.join("logs").join("startup.log")).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2, "{text}");
        assert!(lines[0].ends_with("Secure ADE 没能启动。 |  | 数据文件夹 X 已经有一个 Secure ADE 在用。"), "{text}");
        assert!(lines[1].ends_with(" second"));
        std::fs::remove_dir_all(&dir).unwrap();
        // The window's own reload and print keys are off (OU-02): F5 cannot wipe pending approvals.
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["windows"][0]["browserAcceleratorKeys"], serde_json::json!(false));
    }

    /// RUNS-01: the holder of a data folder is read from its lock file, so its window can be
    /// brought to the front after the dialog; only a live Secure ADE that wrote the file counts
    /// (a file another program holds, naming a process that is gone, names nobody).
    #[test]
    fn the_holder_of_a_data_folder_is_read_from_its_lock() {
        assert_eq!(ade_core::LOCK_FILE, "instance.lock");
        let dir = std::env::temp_dir().join(format!("ade-shell-holder-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let lock = dir.join(ade_core::LOCK_FILE);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
        let me = std::process::id();
        // The writer is known by its creation time, exactly (A2-9), not by a clock reading.
        let created = ade_core::process_created(me).unwrap();
        std::fs::write(&lock, format!("{{\"pid\":{me},\"created\":{created},\"started_ms\":{now}}}")).unwrap();
        assert_eq!(ade_core::lock_holder(&dir), Some(me));
        for text in [
            String::new(),
            r#"{"pid":-1}"#.into(),
            r#"{"pid":99999999999,"created":1}"#.into(),
            format!("{{\"pid\":{me},\"started_ms\":{now}}}"),
            format!("{{\"pid\":{me},\"created\":{}}}", created + 1),
        ] {
            std::fs::write(&lock, &text).unwrap();
            assert_eq!(ade_core::lock_holder(&dir), None, "{text}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// RUNS-01: the window is created hidden and shown only after the core started, so a second
    /// start on a busy data folder shows its dialog alone.
    #[test]
    fn the_window_is_shown_only_after_the_core_started() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["windows"][0]["visible"], serde_json::json!(false));
        let src = include_str!("main.rs");
        let manage = src.find("app.manage(App {").unwrap();
        let show = src.find("let _ = w.show();").unwrap();
        assert!(show > manage, "shown after the core is in place");
    }

    /// P0-01: what the dialog says when the app cannot start: the core's own sentence, and the
    /// data folder.
    #[test]
    fn a_start_that_fails_says_why() {
        let busy = "数据文件夹 C:\\d 已经有一个 Secure ADE 在用。占用它的是进程 42。";
        let text = start_failure_text(busy, Some(Path::new(r"C:\d")));
        assert!(text.starts_with("Secure ADE 没能启动。") && text.contains(busy) && text.ends_with(r"数据文件夹：C:\d"), "{text}");
        assert_eq!(start_failure_text("x", None), "Secure ADE 没能启动。\n\nx");
    }

    /// The only test in this binary that reads the variable: nothing else reads it while it changes.
    #[test]
    fn the_data_folder_override_needs_a_full_path() {
        const VAR: &str = "ADE_DATA_DIR";
        std::env::remove_var(VAR);
        assert_eq!(data_dir_override(), Ok(None), "unset: the app's own data folder");
        std::env::set_var(VAR, r"C:\scratch\ade-data");
        assert_eq!(data_dir_override(), Ok(Some((PathBuf::from(r"C:\scratch\ade-data"), VAR.to_string()))));
        // The window's profile goes with it, unless the caller chose a place for it.
        const PROFILE: &str = "WEBVIEW2_USER_DATA_FOLDER";
        std::env::remove_var(PROFILE);
        scratch_window_profile();
        assert_eq!(std::env::var_os(PROFILE), Some(r"C:\scratch\ade-data".into()));
        std::env::set_var(PROFILE, r"C:\scratch\profile");
        scratch_window_profile();
        assert_eq!(std::env::var_os(PROFILE), Some(r"C:\scratch\profile".into()));
        std::env::remove_var(PROFILE);
        // Set but not a full path: an error, so a test never ends up in the real data.
        for bad in [r"scratch\ade-data", "ade-data", r"\ade-data"] {
            std::env::set_var(VAR, bad);
            let e = data_dir_override().expect_err(bad);
            assert!(e.contains(VAR) && e.contains(bad), "{e}");
            scratch_window_profile();
            assert_eq!(std::env::var_os(PROFILE), None, "nothing is redirected by a value that is refused");
        }
        // Without the variable nothing changes: the app's own profile.
        std::env::remove_var(VAR);
        scratch_window_profile();
        assert_eq!(std::env::var_os(PROFILE), None);
    }
}
