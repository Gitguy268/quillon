#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod complete;
mod files;
mod git;
mod process;
mod search;
mod snapshot;
mod terminal;
mod workspace;

use tauri::{AppHandle, Manager, RunEvent};

/// Ends every program started for the folder that was open.
fn stop_everything(app: &AppHandle) {
    process::stop_all(&app.state::<process::Processes>());
    terminal::close_all(&app.state::<terminal::Terminals>());
}

/// Closes the window the way its close button does, so unsaved text is saved or asked about.
#[cfg(any(target_os = "macos", feature = "e2e"))]
fn quit(app: &AppHandle) {
    match app.get_webview_window("main") {
        Some(w) => drop(w.close()),
        None => app.exit(0),
    }
}

/// The standard macOS menu without "Close Window", because Cmd+W closes a tab here, and with a
/// Quit that does not skip saving.
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let quit = MenuItemBuilder::with_id("quit", "Quit Quillon").accelerator("Cmd+Q").build(app)?;
    MenuBuilder::new(app)
        .item(&SubmenuBuilder::new(app, "Quillon").about(None).separator().services().separator().hide().hide_others().show_all().separator().item(&quit).build()?)
        .item(&SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?)
        .item(&SubmenuBuilder::new(app, "Window").minimize().maximize().fullscreen().build()?)
        .build()
}

/// Runs a test script inside the real window and writes down what it returns.
#[cfg(feature = "e2e")]
#[tauri::command]
fn e2e_done(app: AppHandle, result: String) {
    std::fs::write(std::env::var("QUILLON_E2E_OUT").unwrap(), result).unwrap();
    // Ends as a person would, so the test also covers the last save.
    quit(&app);
}

fn main() {
    // Asking the login shell for its PATH takes a moment; have it ready before it is needed.
    std::thread::spawn(workspace::tool_path);
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(workspace::Workspace::default())
        .manage(process::Processes::default())
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            workspace::open_folder,
            workspace::trust_folder,
            workspace::create_folder,
            workspace::start_folder,
            workspace::new_window,
            files::list_dir,
            files::list_files,
            files::read_file,
            files::write_file,
            files::create_entry,
            files::rename_entry,
            files::trash_entry,
            search::search_text,
            process::process_start,
            process::process_send,
            process::process_stop,
            process::agent_list,
            process::agent_setup,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_drawn,
            terminal::terminal_resize,
            terminal::terminal_close,
            git::git_status,
            git::git_original,
            git::git_stage,
            git::git_commit,
            git::git_branches,
            git::git_switch,
            git::git_sync,
            snapshot::snapshot_take,
            snapshot::snapshot_changes,
            snapshot::snapshot_original,
            snapshot::snapshot_restore,
            complete::complete_status,
            complete::complete,
            open_link,
            #[cfg(feature = "e2e")]
            e2e_done,
        ]);
    #[cfg(target_os = "macos")]
    let app = app.menu(menu).on_menu_event(|app, event| {
        if event.id() == "quit" {
            quit(app);
        }
    });
    #[cfg(feature = "e2e")]
    let app = app.on_page_load(|view, load| {
        if load.event() == tauri::webview::PageLoadEvent::Finished {
            let script = std::fs::read_to_string(std::env::var("QUILLON_E2E_SCRIPT").unwrap()).unwrap();
            view.eval(script).unwrap();
        }
    });
    app.build(tauri::generate_context!()).expect("the window could not be made").run(|app, event| {
        if let RunEvent::Exit = event {
            stop_everything(app);
        }
    });
}

/// Web links open in the browser. Anything else, such as a program or a file, is refused.
#[tauri::command]
fn open_link(app: AppHandle, url: String) -> workspace::Res<()> {
    use tauri_plugin_opener::OpenerExt;
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only web links can be opened.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(workspace::text)
}
