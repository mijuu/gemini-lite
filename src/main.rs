use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::{http::Request, WebViewBuilder, WebViewBuilderExtDarwin};

const HOME_URL: &str = "https://gemini.google.com/";
const DATA_STORE_ID: [u8; 16] = *b"gemini-lite-ds01";
const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ZOOM_MIN: f64 = 0.5;
const ZOOM_MAX: f64 = 3.0;
const ZOOM_STEP: f64 = 0.1;

enum UserEvent {
    Menu(muda::MenuId),
}

fn home_dir() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/tmp".to_string())
}

fn log_path() -> String {
    format!("{}/Library/Logs/gemini-lite.log", home_dir())
}

fn zoom_path() -> PathBuf {
    PathBuf::from(format!(
        "{}/Library/Application Support/Gemini Lite/zoom.txt",
        home_dir()
    ))
}

fn load_zoom() -> f64 {
    fs::read_to_string(zoom_path())
        .ok()
        .and_then(|s| s.trim().parse::<f64>().ok())
        .filter(|z| z.is_finite() && *z >= ZOOM_MIN && *z <= ZOOM_MAX)
        .unwrap_or(1.0)
}

fn save_zoom(z: f64) {
    let p = zoom_path();
    if let Some(dir) = p.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(p, format!("{z:.2}\n"));
}

fn append_log(line: &str) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path())
    {
        let _ = writeln!(f, "{ts} {line}");
    }
}

#[cfg(target_os = "macos")]
fn install_menu() -> muda::Menu {
    use muda::accelerator::{Accelerator, Code, Modifiers};
    use muda::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let app = Submenu::with_items(
        "Gemini Lite",
        true,
        &[
            &PredefinedMenuItem::about(None, None),
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::quit(None),
        ],
    )
    .unwrap();
    let edit = Submenu::with_items(
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(None),
            &PredefinedMenuItem::redo(None),
            &PredefinedMenuItem::separator(),
            &PredefinedMenuItem::cut(None),
            &PredefinedMenuItem::copy(None),
            &PredefinedMenuItem::paste(None),
            &PredefinedMenuItem::select_all(None),
        ],
    )
    .unwrap();
    let view = Submenu::with_items(
        "View",
        true,
        &[
            &MenuItem::with_id(
                "zoom_in",
                "Zoom In",
                true,
                Some(Accelerator::new(Some(Modifiers::SUPER), Code::Equal)),
            ),
            &MenuItem::with_id(
                "zoom_out",
                "Zoom Out",
                true,
                Some(Accelerator::new(Some(Modifiers::SUPER), Code::Minus)),
            ),
            &MenuItem::with_id(
                "zoom_reset",
                "Actual Size",
                true,
                Some(Accelerator::new(Some(Modifiers::SUPER), Code::Digit0)),
            ),
            &PredefinedMenuItem::separator(),
            &MenuItem::with_id("usage", "Usage Limits\u{2026}", true, None),
        ],
    )
    .unwrap();
    let menu = Menu::new();
    menu.append_items(&[&app, &edit, &view]).unwrap();
    menu.init_for_nsapp();
    menu
}

fn main() -> wry::Result<()> {
    let _ = fs::write(log_path(), b"");

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    muda::MenuEvent::set_event_handler(Some(move |event: muda::MenuEvent| {
        let _ = proxy.send_event(UserEvent::Menu(event.id));
    }));

    let window = WindowBuilder::new()
        .with_title("Gemini Lite")
        .with_inner_size(LogicalSize::new(1180.0, 860.0))
        .build(&event_loop)
        .expect("failed to build window");

    #[cfg(target_os = "macos")]
    let _menu = install_menu();

    let mut zoom = load_zoom();
    let webview = WebViewBuilder::new()
        .with_url(HOME_URL)
        .with_accept_first_mouse(true)
        .with_user_agent(UA)
        .with_data_store_identifier(DATA_STORE_ID)
        .with_initialization_script_for_main_only(include_str!("inject.js"), true)
        .with_ipc_handler(|req: Request<String>| {
            let body = req.body().clone();
            if let Some(url) = body.strip_prefix("OPEN ") {
                if url.starts_with("https://") || url.starts_with("http://") {
                    let _ = std::process::Command::new("open").arg(url).spawn();
                }
            } else {
                append_log(&body);
            }
        })
        .build(&window)?;
    if (zoom - 1.0).abs() > 0.001 {
        let _ = webview.zoom(zoom);
    }
    append_log(&format!("[app] launched zoom={zoom:.2}"));

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::Menu(id)) => {
                if id.0 == "usage" {
                    let js = "window.__glUsageFetch ? window.__glUsageFetch(true) : null";
                    if let Err(e) = webview.evaluate_script(js) {
                        append_log(&format!("[usage] eval failed: {e}"));
                    } else {
                        append_log("[usage] requested");
                    }
                    return;
                }
                let new_zoom = match id.0.as_str() {
                    "zoom_in" => Some((zoom + ZOOM_STEP).min(ZOOM_MAX)),
                    "zoom_out" => Some((zoom - ZOOM_STEP).max(ZOOM_MIN)),
                    "zoom_reset" => Some(1.0),
                    _ => None,
                };
                if let Some(nz) = new_zoom {
                    zoom = (nz * 10.0).round() / 10.0;
                    let _ = webview.zoom(zoom);
                    save_zoom(zoom);
                    append_log(&format!("[zoom] {zoom:.2}"));
                }
            }
            _ => {}
        }
    });
}
