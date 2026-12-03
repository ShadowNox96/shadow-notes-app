use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    fs,
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

// ---------- almacenamiento ----------
// Las notas viven en ~/Documents/Notas: carpetas reales y un .html por nota.

fn root() -> Result<PathBuf, String> {
    let home = std::env::var("HOME").map_err(|e| e.to_string())?;
    let p = PathBuf::from(home).join("Documents").join("Notas");
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(p)
}

/// Convierte una ruta relativa del frontend en ruta absoluta, bloqueando `..` y absolutas.
fn safe(rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("ruta inválida".into());
    }
    Ok(root()?.join(p))
}

fn rel_of(path: &Path) -> String {
    let r = root().unwrap_or_default();
    path.strip_prefix(&r)
        .unwrap_or(path)
        .to_string_lossy()
        .to_string()
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn modified_secs(p: &Path) -> u64 {
    fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn clean_name(name: &str) -> String {
    name.trim()
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '\0'))
        .collect::<String>()
        .trim_matches('.')
        .to_string()
}

// ---------- texto plano de una nota ----------

/// HTML -> texto plano. Las contraseñas `{{...}}` se enmascaran para que
/// nunca salgan en vistas previas ni resultados de búsqueda.
fn plain_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut tag = String::new();
    for c in html.chars() {
        if in_tag {
            if c == '>' {
                in_tag = false;
                let t = tag.trim_start_matches('/').to_lowercase();
                let name: String = t.chars().take_while(|c| c.is_alphanumeric()).collect();
                if matches!(
                    name.as_str(),
                    "div" | "p" | "br" | "li" | "h1" | "h2" | "h3" | "ul" | "ol" | "tr" | "table"
                ) {
                    out.push('\n');
                } else if matches!(name.as_str(), "td" | "th") {
                    out.push(' ');
                }
                tag.clear();
            } else {
                tag.push(c);
            }
        } else if c == '<' {
            in_tag = true;
        } else {
            out.push(c);
        }
    }
    let out = out
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&");
    mask_passwords(&out)
}

fn mask_passwords(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("{{") {
        match rest[i + 2..].find("}}") {
            Some(j) => {
                out.push_str(&rest[..i]);
                out.push_str("••••••");
                rest = &rest[i + 2 + j + 2..];
            }
            None => break,
        }
    }
    out.push_str(rest);
    out
}

// ---------- árbol ----------

#[derive(Serialize)]
struct Node {
    name: String,
    path: String,
    is_folder: bool,
    title: String,
    preview: String,
    modified: u64,
    children: Vec<Node>,
}

fn build(dir: &Path) -> Vec<Node> {
    let mut nodes = vec![];
    let Ok(rd) = fs::read_dir(dir) else { return nodes };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let p = e.path();
        if p.is_dir() {
            nodes.push(Node {
                path: rel_of(&p),
                is_folder: true,
                title: name.clone(),
                name,
                preview: String::new(),
                modified: modified_secs(&p),
                children: build(&p),
            });
        } else if name.ends_with(".html") {
            let text = plain_text(&fs::read_to_string(&p).unwrap_or_default());
            let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
            let title: String = lines.next().unwrap_or("Nueva nota").chars().take(80).collect();
            let preview: String = lines.next().unwrap_or("").chars().take(80).collect();
            nodes.push(Node {
                path: rel_of(&p),
                is_folder: false,
                name,
                title,
                preview,
                modified: modified_secs(&p),
                children: vec![],
            });
        }
    }
    nodes.sort_by(|a, b| {
        b.is_folder
            .cmp(&a.is_folder)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    nodes
}

#[tauri::command]
fn list_tree() -> Result<Vec<Node>, String> {
    Ok(build(&root()?))
}

#[tauri::command]
fn create_note(parent: String) -> Result<String, String> {
    let dir = safe(&parent)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = dir.join(format!("nota-{}.html", now_ms()));
    fs::write(&p, "").map_err(|e| e.to_string())?;
    Ok(rel_of(&p))
}

#[tauri::command]
fn create_folder(parent: String, name: String) -> Result<String, String> {
    let name = clean_name(&name);
    if name.is_empty() {
        return Err("nombre vacío".into());
    }
    let p = safe(&parent)?.join(&name);
    if p.exists() {
        return Err("ya existe una carpeta con ese nombre".into());
    }
    fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    Ok(rel_of(&p))
}

#[tauri::command]
fn rename_folder(path: String, new_name: String) -> Result<String, String> {
    let new_name = clean_name(&new_name);
    if new_name.is_empty() {
        return Err("nombre vacío".into());
    }
    let from = safe(&path)?;
    if !from.is_dir() || path.is_empty() {
        return Err("no es una carpeta".into());
    }
    let to = from.parent().ok_or("sin padre")?.join(&new_name);
    if to.exists() {
        return Err("ya existe una carpeta con ese nombre".into());
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())?;
    Ok(rel_of(&to))
}

#[tauri::command]
fn read_note(path: String) -> Result<String, String> {
    fs::read_to_string(safe(&path)?).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_note(path: String, content: String) -> Result<(), String> {
    let p = safe(&path)?;
    // escritura atómica: nunca deja una nota a medias si la app se cierra
    let tmp = p.with_extension("html.tmp");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// Borrar = mover a .trash dentro de Notas (recuperable desde Finder).
#[tauri::command]
fn delete_entry(path: String) -> Result<(), String> {
    if path.is_empty() {
        return Err("ruta inválida".into());
    }
    let p = safe(&path)?;
    // una nota vacía no merece papelera
    if p.is_file() && fs::read_to_string(&p).map(|s| s.trim().is_empty()).unwrap_or(false) {
        return fs::remove_file(&p).map_err(|e| e.to_string());
    }
    let trash = root()?.join(".trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let name = p.file_name().ok_or("sin nombre")?.to_string_lossy().to_string();
    fs::rename(&p, trash.join(format!("{}-{}", now_ms(), name))).map_err(|e| e.to_string())
}

// ---------- imágenes ----------

#[tauri::command]
fn save_image(data: String, ext: String) -> Result<String, String> {
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(5).collect();
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let dir = root()?.join(".assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("img-{}.{}", now_ms(), if ext.is_empty() { "png" } else { &ext });
    fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

#[tauri::command]
fn read_image(name: String) -> Result<String, String> {
    if name.contains('/') || name.contains("..") {
        return Err("nombre inválido".into());
    }
    let bytes = fs::read(root()?.join(".assets").join(&name)).map_err(|e| e.to_string())?;
    let mime = match name.rsplit('.').next().unwrap_or("") {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    };
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

// ---------- búsqueda global ----------

#[derive(Serialize)]
struct Hit {
    path: String,
    title: String,
    snippet: String,
    modified: u64,
}

fn lower(s: &str) -> Vec<char> {
    s.chars().map(|c| c.to_lowercase().next().unwrap_or(c)).collect()
}

fn walk(dir: &Path, q: &[char], out: &mut Vec<Hit>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if out.len() >= 100 {
            return;
        }
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let p = e.path();
        if p.is_dir() {
            walk(&p, q, out);
        } else if name.ends_with(".html") {
            let text = plain_text(&fs::read_to_string(&p).unwrap_or_default());
            let chars: Vec<char> = text.chars().collect();
            let low = lower(&text);
            if low.len() < q.len() {
                continue;
            }
            if let Some(i) = low.windows(q.len()).position(|w| w == q) {
                let start = i.saturating_sub(30);
                let end = (i + q.len() + 60).min(chars.len());
                let snippet: String = chars[start..end]
                    .iter()
                    .collect::<String>()
                    .replace('\n', " ");
                let title: String = text
                    .lines()
                    .map(str::trim)
                    .find(|l| !l.is_empty())
                    .unwrap_or("Nueva nota")
                    .chars()
                    .take(80)
                    .collect();
                out.push(Hit {
                    path: rel_of(&p),
                    title,
                    snippet,
                    modified: modified_secs(&p),
                });
            }
        }
    }
}

#[tauri::command]
fn search(query: String) -> Result<Vec<Hit>, String> {
    let q = lower(query.trim());
    if q.is_empty() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    walk(&root()?, &q, &mut out);
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(out)
}

// ---------- enlaces ----------

/// Abre un enlace en el navegador predeterminado. Solo http, https y mailto.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let l = url.to_lowercase();
    if !(l.starts_with("http://") || l.starts_with("https://") || l.starts_with("mailto:")) {
        return Err("solo se permiten enlaces http, https o mailto".into());
    }
    std::process::Command::new("open")
        .arg(&url)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- arranque ----------

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // 800 de ancho, hasta 1000 de alto sin pasarse de la pantalla, y centrada
            if let Some(w) = app.get_webview_window("main") {
                if let Ok(Some(m)) = w.current_monitor() {
                    let s = m.scale_factor();
                    let max_h = m.size().height as f64 / s * 0.9;
                    let _ = w.set_size(tauri::LogicalSize::new(800.0, max_h.min(1000.0)));
                }
                let _ = w.center();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_tree,
            create_note,
            create_folder,
            rename_folder,
            read_note,
            write_note,
            delete_entry,
            save_image,
            read_image,
            search,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar la app");
}
