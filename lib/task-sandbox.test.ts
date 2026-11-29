import { describe, expect, it } from "vitest"
import { decompressFromBase64 } from "lz-string"
import {
  buildCodeSandboxParameters,
  buildStackBlitzProject,
  buildStarterFilesForTask,
  compilePreviewSrcDoc,
  getLanguageLabelForFile,
  getMonacoLanguageForFile,
  getTaskSandboxMeta,
  isPythonRelatedTask,
} from "./task-sandbox"

function decodeCsbParams(params: string) {
  const padded = params.replace(/-/g, "+").replace(/_/g, "/")
  const mod = padded.length % 4
  const normalized = mod ? padded + "=".repeat(4 - mod) : padded
  return JSON.parse(decompressFromBase64(normalized) || "{}") as {
    files: Record<string, { content: string }>
  }
}

describe("compilePreviewSrcDoc (react)", () => {
  it("loads pinned React 18.3.1 and ReactDOM 18.3.1 UMD builds from cdnjs and mounts with ReactDOM.createRoot", () => {
    const result = compilePreviewSrcDoc(
      {
        "src/App.jsx": `import React, { useReducer, useId } from "react";
export default function App() {
  const id = useId();
  const [count, inc] = useReducer((c) => c + 1, 0);
  return <button id={id} onClick={inc}>{count}</button>;
}`,
        "src/styles.css": "button { color: orange; }",
        "index.html": '<!DOCTYPE html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>',
      },
      "react"
    )

    expect(result.compileError).toBeNull()
    expect(result.html).toContain(
      "https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"
    )
    expect(result.html).toContain(
      "https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"
    )
    expect(result.html).toContain("ReactDOM.createRoot(mountNode).render(React.createElement(AppComponent, null))")
    expect(result.html).toContain("Preview Runtime Error")
    expect(result.html).not.toContain('/src/main.jsx')
    expect(result.html).not.toContain("MICRO_REACT_IFRAME_RUNTIME")
    expect(result.html).not.toContain("hookStates")
  })

  it("returns compileError on invalid JSX", () => {
    const result = compilePreviewSrcDoc(
      {
        "src/App.jsx": "export default function App() { return <div>; }",
      },
      "react"
    )

    expect(result.compileError).toBeTruthy()
    expect(result.html).toContain("JSX Compile Error")
  })
})

describe("buildStarterFilesForTask (react vite)", () => {
  it("generates a Vite + React starter and Vite CodeSandbox config", () => {
    const starter = buildStarterFilesForTask(
      {
        id: "t1",
        title: "Build dashboard cards",
        task_type: "frontend",
        suggested_owner: "@Maya",
        due_date: "2026-12-01",
        status: "todo",
      },
      "Launch Room",
      "Capstone UI",
      "react"
    )

    expect(starter.templateMode).toBe("react")
    expect(starter.files["vite.config.js"]).toContain("@vitejs/plugin-react")
    expect(starter.files["src/main.jsx"]).toContain("./App.jsx")
    const pkg = JSON.parse(starter.files["package.json"]) as {
      scripts?: { dev?: string }
      devDependencies?: { vite?: string }
    }
    expect(pkg.scripts?.dev).toBe("vite")
    expect(pkg.devDependencies?.vite).toBeTruthy()

    const decoded = decodeCsbParams(buildCodeSandboxParameters(starter.files, "react"))
    const csbConfig = JSON.parse(decoded.files["sandbox.config.json"].content) as {
      template?: string
      container?: { startScript?: string }
    }
    expect(csbConfig.template).toBe("node")
    expect(csbConfig.container?.startScript).toBe("dev")
  })
})

describe("buildStarterFilesForTask (backend)", () => {
  it("generates index.js for node:http and references an existing start file in package.json", () => {
    const starter = buildStarterFilesForTask(
      {
        id: "t4",
        title: "Build webhook receiver endpoint",
        description: "Validate JSON payloads and return acknowledgement",
        task_type: "backend",
        suggested_owner: "@Priya",
        due_date: "2026-12-01",
        status: "todo",
      },
      "Launch Room",
      "Capstone service",
      "backend"
    )

    expect(starter.templateMode).toBe("backend")
    expect(starter.files["handler.ts"]).toBeTruthy()
    expect(starter.files["package.json"]).toBeTruthy()

    const pkg = JSON.parse(starter.files["package.json"]) as {
      main?: string
      scripts?: { start?: string }
    }
    expect(pkg.main).toBe("index.js")
    expect(pkg.scripts?.start).toBe("node index.js")

    const startTarget = pkg.scripts?.start?.replace(/^node\s+/, "").trim() || ""
    expect(startTarget).toBe("index.js")
    expect(starter.files[startTarget]).toBeTruthy()
    expect(starter.files[startTarget]).toContain('require("node:http")')
    expect(starter.files[startTarget]).toContain("process.env.PORT")
    expect(starter.files[startTarget]).toContain("3000")
    expect(starter.files[startTarget]).toContain("/api/t4")

    const decoded = decodeCsbParams(buildCodeSandboxParameters(starter.files, "backend"))
    const csbConfig = JSON.parse(decoded.files["sandbox.config.json"].content) as {
      template?: string
      container?: { startScript?: string }
    }
    expect(csbConfig.template).toBe("node")
    expect(csbConfig.container?.startScript).toBe("start")
  })
})

describe("buildStackBlitzProject", () => {
  it("uses node template for react/backend and html for vanilla/design", () => {
    const task = { id: "t2", title: "Build API", description: "Node API" }
    expect(buildStackBlitzProject({ "src/App.jsx": "" }, "react", task).template).toBe("node")
    expect(buildStackBlitzProject({ "index.js": "" }, "backend", task).template).toBe("node")
    expect(buildStackBlitzProject({ "index.html": "" }, "vanilla", task).template).toBe("html")
    expect(buildStackBlitzProject({ "index.html": "" }, "design", task).template).toBe("html")
  })
})

describe("isPythonRelatedTask & language helpers", () => {
  it("detects Python tasks without false positives on React/Node tasks", () => {
    expect(isPythonRelatedTask({ title: "Build FastAPI scraper in Python" })).toBe(true)
    expect(isPythonRelatedTask({ title: "Train model", description: "Use pandas and pytest" })).toBe(true)
    expect(isPythonRelatedTask({ title: "Setup handler" }, { "worker.py": "print('ok')" })).toBe(true)
    expect(isPythonRelatedTask({ title: "Build responsive React navbar" })).toBe(false)
    expect(getLanguageLabelForFile("src/App.jsx")).toBe("JavaScript JSX")
    expect(getLanguageLabelForFile("handler.ts")).toBe("TypeScript")
  })

  it("maps sandbox filenames to Monaco editor language IDs", () => {
    expect(getMonacoLanguageForFile("src/App.jsx")).toBe("javascript")
    expect(getMonacoLanguageForFile("index.js")).toBe("javascript")
    expect(getMonacoLanguageForFile("handler.ts")).toBe("typescript")
    expect(getMonacoLanguageForFile("App.tsx")).toBe("typescript")
    expect(getMonacoLanguageForFile("src/styles.css")).toBe("css")
    expect(getMonacoLanguageForFile("index.html")).toBe("html")
    expect(getMonacoLanguageForFile("package.json")).toBe("json")
    expect(getMonacoLanguageForFile("TASK_BRIEF.md")).toBe("markdown")
    expect(getMonacoLanguageForFile("worker.py")).toBe("python")
    expect(getMonacoLanguageForFile(".env.example")).toBe("plaintext")
  })
})

describe("getTaskSandboxMeta", () => {
  it("enables live preview and CodeSandbox for frontend and design, CodeSandbox-only for backend, and brief-only for research", () => {
    expect(getTaskSandboxMeta({ title: "Build navbar", task_type: "frontend" })).toMatchObject({
      defaultTemplate: "react",
      supportsLivePreview: true,
      supportsCodeSandbox: true,
    })
    expect(getTaskSandboxMeta({ title: "Wireframe onboarding", task_type: "design" })).toMatchObject({
      defaultTemplate: "design",
      supportsLivePreview: true,
      supportsCodeSandbox: true,
    })
    expect(getTaskSandboxMeta({ title: "Create REST endpoint", task_type: "backend" })).toMatchObject({
      defaultTemplate: "backend",
      supportsLivePreview: false,
      supportsCodeSandbox: true,
    })
    expect(getTaskSandboxMeta({ title: "Competitor survey", task_type: "research" })).toMatchObject({
      defaultTemplate: "research",
      supportsLivePreview: false,
      supportsCodeSandbox: false,
    })
  })
})

