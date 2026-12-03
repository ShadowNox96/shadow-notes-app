<div align="center">

<img src="app-icon.png" alt="Icono de ShadowNotes" width="140" />

# ShadowNotes

**Una app de notas ligera para macOS. Tus notas son archivos, y se quedan en tu equipo.**

![Tauri](https://img.shields.io/badge/Tauri-2-24C8D8?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-vanilla-F7DF1E?logo=javascript&logoColor=black)
![Plataforma](https://img.shields.io/badge/plataforma-macOS-lightgrey?logo=apple)

</div>

---

## ✨ Características

- 📁 **Carpetas y subcarpetas** que son carpetas reales en tu disco
- ✍️ **Editor con formato:** negrita, cursiva, subrayado, tachado, títulos y listas
- ✅ **Listas de tareas** con casillas para marcar
- 📊 **Tablas** editables, con navegación por `Tab`
- 🔗 **Enlaces automáticos** que se abren en tu navegador
- 🖼️ **Imágenes** al pegar o arrastrar
- 🔑 **Contraseñas ocultas:** escribe `{{secreto}}` y se muestra como `••••••••` con un botón para revelarlo
- 🔍 **Búsqueda global** en todas las notas
- 💾 **Autoguardado** mientras escribes
- 🗑️ **Papelera recuperable** desde Finder
- 🌗 **Modo claro y oscuro** según el sistema

## ⌨️ Atajos

| Atajo | Acción |
|---|---|
| `⌘ N` | Nueva nota |
| `⇧ ⌘ N` | Nueva carpeta |
| `⌘ F` | Buscar |
| `⌘ B` / `⌘ I` / `⌘ U` | Negrita / cursiva / subrayado |
| `⌘ K` | Insertar o editar enlace |
| `⇧ ⌘ L` | Lista de tareas |
| `Tab` / `⇧ Tab` | Celda siguiente / anterior en una tabla |

## 🚀 Instalación

### Requisitos

- macOS con las Xcode Command Line Tools (`xcode-select --install`)
- [Rust](https://www.rust-lang.org/tools/install)
- [Node.js](https://nodejs.org/) y [pnpm](https://pnpm.io/)

### Desarrollo

```bash
git clone https://github.com/ShadowNox96/shadow-notes-app.git
cd shadow-notes-app
pnpm install
pnpm dev
```

### Compilar la app

```bash
pnpm build
```

La aplicación queda en `src-tauri/target/release/bundle/macos/ShadowNotes.app`.

## 🗂️ Dónde se guardan las notas

```text
~/Documents/Notas/
├── Mi carpeta/
│   └── nota-1700000000000.html   # una nota = un archivo HTML
├── .assets/                      # imágenes
└── .trash/                       # notas y carpetas eliminadas
```

> [!WARNING]
> La sintaxis `{{secreto}}` **solo oculta** el texto en pantalla, en las vistas previas y en los resultados de búsqueda. **No lo cifra:** queda en texto plano dentro del archivo de la nota. Para credenciales importantes usa un gestor de contraseñas.

## 🧱 Estructura del proyecto

```text
.
├── ui/                 # Interfaz: HTML, CSS y JavaScript sin frameworks
│   ├── index.html
│   ├── style.css
│   └── app.js
└── src-tauri/          # Backend en Rust
    ├── src/lib.rs      # Almacenamiento, búsqueda, imágenes y enlaces
    └── tauri.conf.json
```

---

<div align="center">

Hecho por [**ShadowNox96**](https://github.com/ShadowNox96)

</div>
