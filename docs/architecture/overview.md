# Architecture

## Parts

- `backend/src/studiolo/contracts` contains shared action and data contracts.
- `backend/src/studiolo/storage` owns SQLite, migrations, the Markdown vault, embeddings, and file paths.
- `backend/src/studiolo/kernel` provides the action registry, invocation, approvals, and events.
- `backend/src/studiolo/agents` provides model profiles, agent runtime, skills, and tool selection.
- `backend/src/studiolo/modules` contains Library, Board, Capture, Chat, Skills, Automations, and Settings actions. The automation scheduler lives in `backend/src/studiolo/modules/automations/`; search actions live in Library and Settings.
- `backend/src/studiolo/api` exposes health, events, chat, library import, and registry actions over FastAPI.
- `backend/src/studiolo/mcp` exposes selected registry actions to MCP clients.
- `backend/src/studiolo/cli` composes the local server and command line interface.
- `frontend/src` contains the React application, feature areas, UI components, and generated API client.
- `backend/src/studiolo/system` contains the System agents, System skills, tool guides (`tools.yaml`) and the tool finder index.
- `desktop/src-tauri` contains the Tauri 2 Windows desktop shell around the local application.

## Main flow

The CLI starts the FastAPI application. The app builds one action registry and registers kernel, module, and agent actions. API routes and the MCP server invoke actions through the kernel. The kernel coordinates module work and storage access. The frontend calls the local API through the generated client. In desktop builds, the Tauri shell starts the bundled backend, which serves the built frontend on loopback, and points its window at that address.
