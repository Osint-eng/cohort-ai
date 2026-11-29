"use client"

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { User } from "firebase/auth"
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Files,
  FileText,
  FolderOpen,
  Info,
  LoaderCircle,
  PanelRight,
  Play,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from "lucide-react"
import {
  generateTaskSandboxWithCohort,
  type Task,
  type TaskStatus,
} from "@/lib/api"
import {
  buildCodeSandboxParameters,
  buildStackBlitzProject,
  buildStarterFilesForTask,
  compilePreviewSrcDoc,
  getLanguageLabelForFile,
  getTaskSandboxMeta,
  isPythonRelatedTask,
  type SandboxFiles,
  type SandboxTemplateMode,
} from "@/lib/task-sandbox"
import "@/app/styles/sandbox.css"

const VALID_TEMPLATE_MODES = new Set<SandboxTemplateMode>([
  "react",
  "vanilla",
  "backend",
  "design",
  "research",
])

function isValidTemplateMode(value: unknown): value is SandboxTemplateMode {
  return typeof value === "string" && VALID_TEMPLATE_MODES.has(value as SandboxTemplateMode)
}

function getFileExtensionTag(fileName: string): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".jsx")) return "JSX"
  if (lower.endsWith(".tsx")) return "TSX"
  if (lower.endsWith(".ts")) return "TS"
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "JS"
  if (lower.endsWith(".css")) return "CSS"
  if (lower.endsWith(".html")) return "HTML"
  if (lower.endsWith(".json")) return "JSON"
  if (lower.endsWith(".md")) return "MD"
  if (lower.endsWith(".py")) return "PY"
  return "TXT"
}

function getTemplateStatusLabel(mode: SandboxTemplateMode): string {
  switch (mode) {
    case "react":
      return "React (Vite)"
    case "vanilla":
      return "HTML / CSS / JS"
    case "backend":
      return "Node.js"
    case "design":
      return "Design Spec"
    case "research":
      return "Markdown Brief"
  }
}

function renderBriefPreviewLines(markdown: string) {
  return markdown.split("\n").map((line, idx) => {
    if (line.startsWith("# ")) {
      return (
        <h4 key={idx} className="sb-md-h1">
          {line.slice(2)}
        </h4>
      )
    }
    if (line.startsWith("## ")) {
      return (
        <h5 key={idx} className="sb-md-h2">
          {line.slice(3)}
        </h5>
      )
    }
    if (line.startsWith("- ")) {
      return (
        <div key={idx} className="sb-md-li">
          <span aria-hidden="true">•</span>
          <span>{line.slice(2).replace(/\*\*/g, "")}</span>
        </div>
      )
    }
    if (/^\d+\.\s/.test(line)) {
      return (
        <div key={idx} className="sb-md-li">
          <span>{line.replace(/\*\*/g, "")}</span>
        </div>
      )
    }
    if (line.startsWith("|")) {
      return (
        <div key={idx} className="sb-md-table-row">
          {line}
        </div>
      )
    }
    if (!line.trim()) {
      return <div key={idx} className="sb-md-spacer" />
    }
    return (
      <p key={idx} className="sb-md-p">
        {line.replace(/\*\*/g, "")}
      </p>
    )
  })
}

export default function TaskSandboxModal({
  task,
  roomCode,
  roomTitle,
  projectSummary,
  user,
  updatingStatus,
  onStatusChange,
  onClose,
  onToast,
}: {
  task: Task
  roomCode: string
  roomTitle: string
  projectSummary: string
  user: User
  updatingStatus: boolean
  onStatusChange: (status: TaskStatus) => void
  onClose: () => void
  onToast: (msg: string, tone?: "success" | "error") => void
}) {
  const meta = useMemo(() => getTaskSandboxMeta(task), [task])
  const storageKey = `cohort-sandbox:${roomCode}:${task.id}`

  const [templateMode, setTemplateMode] = useState<SandboxTemplateMode>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = sessionStorage.getItem(storageKey)
        if (raw) {
          const parsed = JSON.parse(raw) as { templateMode?: unknown }
          if (isValidTemplateMode(parsed.templateMode)) {
            return parsed.templateMode
          }
        }
      } catch {
        // Ignore invalid draft cache
      }
    }
    return meta.defaultTemplate
  })

  const starterSnapshot = useMemo(
    () =>
      buildStarterFilesForTask(task, roomTitle, projectSummary, templateMode).files,
    [task, roomTitle, projectSummary, templateMode]
  )

  const [files, setFiles] = useState<SandboxFiles>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = sessionStorage.getItem(storageKey)
        if (raw) {
          const parsed = JSON.parse(raw) as {
            files?: SandboxFiles
            templateMode?: unknown
          }
          if (parsed.files && Object.keys(parsed.files).length > 0) {
            return parsed.files
          }
        }
      } catch {
        // Fallback to starter builder
      }
    }
    return buildStarterFilesForTask(
      task,
      roomTitle,
      projectSummary,
      meta.defaultTemplate
    ).files
  })

  const fileNames = useMemo(() => Object.keys(files), [files])
  const [activeFile, setActiveFile] = useState<string>(() => fileNames[0] || "")
  const [openTabs, setOpenTabs] = useState<string[]>(() =>
    fileNames.slice(0, 3)
  )
  const [showExplorer, setShowExplorer] = useState(true)
  const [showPreviewPane, setShowPreviewPane] = useState(true)
  const [debouncedFiles, setDebouncedFiles] = useState<SandboxFiles>(files)
  const [previewNonce, setPreviewNonce] = useState(0)
  const [generatingAi, setGeneratingAi] = useState(false)
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({
    line: 1,
    col: 1,
  })

  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const gutterRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!fileNames.includes(activeFile)) {
      const next = fileNames[0] || ""
      setActiveFile(next)
    }
    setOpenTabs((prev) => {
      const valid = prev.filter((name) => fileNames.includes(name))
      if (valid.length > 0) return valid
      return fileNames.slice(0, 3)
    })
  }, [fileNames, activeFile])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFiles(files)
      try {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({ templateMode, files })
        )
      } catch {
        // Ignore storage quota errors
      }
    }, 180)
    return () => window.clearTimeout(timer)
  }, [files, templateMode, storageKey])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !generatingAi) {
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose, generatingAi])

  const isPreviewable =
    templateMode === "react" ||
    templateMode === "vanilla" ||
    templateMode === "design"

  const isRunnableTemplate =
    isPreviewable || templateMode === "backend" || meta.supportsCodeSandbox

  const isPythonTask = useMemo(
    () => isPythonRelatedTask(task, files),
    [task, files]
  )

  const previewResult = useMemo(() => {
    if (!isPreviewable) return { html: "", compileError: null }
    return compilePreviewSrcDoc(debouncedFiles, templateMode)
  }, [debouncedFiles, templateMode, isPreviewable])

  const codeSandboxParams = useMemo(() => {
    if (!isRunnableTemplate) return ""
    return buildCodeSandboxParameters(files, templateMode)
  }, [files, templateMode, isRunnableTemplate])

  const stackBlitzProject = useMemo(() => {
    if (!isRunnableTemplate) return null
    return buildStackBlitzProject(files, templateMode, task, roomTitle)
  }, [files, templateMode, task, roomTitle, isRunnableTemplate])

  const activeContent = files[activeFile] || ""
  const lineCount = useMemo(
    () => Math.max(1, activeContent.split("\n").length),
    [activeContent]
  )

  const openFileTab = (fileName: string) => {
    setActiveFile(fileName)
    setCursorPos({ line: 1, col: 1 })
    setOpenTabs((prev) => (prev.includes(fileName) ? prev : [...prev, fileName]))
  }

  const closeFileTab = (fileName: string) => {
    if (openTabs.length <= 1) return
    const nextTabs = openTabs.filter((t) => t !== fileName)
    setOpenTabs(nextTabs)
    if (activeFile === fileName) {
      setActiveFile(nextTabs[nextTabs.length - 1] || fileNames[0] || "")
      setCursorPos({ line: 1, col: 1 })
    }
  }

  const updateCursorPos = (target: HTMLTextAreaElement) => {
    const start = target.selectionStart ?? 0
    const before = target.value.slice(0, start)
    const lines = before.split("\n")
    setCursorPos({
      line: lines.length,
      col: (lines[lines.length - 1]?.length ?? 0) + 1,
    })
  }

  const handleRunPreview = () => {
    setDebouncedFiles(files)
    setShowPreviewPane(true)
    setPreviewNonce((n) => n + 1)
  }

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && isPreviewable) {
      event.preventDefault()
      handleRunPreview()
      return
    }
    if (event.key === "Tab") {
      event.preventDefault()
      const el = event.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      const value = el.value
      const nextValue = value.slice(0, start) + "  " + value.slice(end)
      setFiles((prev) => ({ ...prev, [activeFile]: nextValue }))
      window.requestAnimationFrame(() => {
        if (editorRef.current) {
          editorRef.current.selectionStart = start + 2
          editorRef.current.selectionEnd = start + 2
          updateCursorPos(editorRef.current)
        }
      })
    }
  }

  const handleSwitchTemplate = (nextMode: SandboxTemplateMode) => {
    if (nextMode === templateMode) return
    const built = buildStarterFilesForTask(task, roomTitle, projectSummary, nextMode)
    const nextNames = Object.keys(built.files)
    setTemplateMode(built.templateMode)
    setFiles(built.files)
    setDebouncedFiles(built.files)
    setActiveFile(nextNames[0] || "")
    setOpenTabs(nextNames.slice(0, 3))
    setShowPreviewPane(true)
    setCursorPos({ line: 1, col: 1 })
    setPreviewNonce((n) => n + 1)
  }

  const handleResetStarter = () => {
    const built = buildStarterFilesForTask(task, roomTitle, projectSummary, templateMode)
    const nextNames = Object.keys(built.files)
    setFiles(built.files)
    setDebouncedFiles(built.files)
    setActiveFile(nextNames[0] || "")
    setOpenTabs(nextNames.slice(0, 3))
    setCursorPos({ line: 1, col: 1 })
    setPreviewNonce((n) => n + 1)
    onToast("Starter template reset")
  }

  const handleGenerateWithCohort = async () => {
    if (generatingAi) return
    setGeneratingAi(true)
    try {
      const generated = await generateTaskSandboxWithCohort(
        roomCode,
        user,
        task.id,
        templateMode
      )
      const nextNames = Object.keys(generated.files)
      setTemplateMode(generated.templateMode)
      setFiles(generated.files)
      setDebouncedFiles(generated.files)
      setActiveFile(nextNames[0] || "")
      setOpenTabs(nextNames.slice(0, 3))
      setShowPreviewPane(true)
      setCursorPos({ line: 1, col: 1 })
      setPreviewNonce((n) => n + 1)
      onToast("@cohort generated a custom starter for " + task.id)
    } catch (cause) {
      const msg =
        cause instanceof Error
          ? cause.message
          : "Could not generate starter right now."
      onToast(msg, "error")
    } finally {
      setGeneratingAi(false)
    }
  }

  const handleCopyActiveFile = async () => {
    const content = files[activeFile] || ""
    await navigator.clipboard?.writeText(content).catch(() => {})
    onToast(`Copied ${activeFile}`)
  }

  const handleDownloadBrief = () => {
    const content =
      files["RESEARCH_BRIEF.md"] ||
      files["TASK_BRIEF.md"] ||
      Object.values(files)[0] ||
      ""
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${task.id}-${meta.type}-starter.md`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    onToast("Starter brief downloaded")
  }

  const handleOpenBriefTab = () => {
    const briefFile = files["RESEARCH_BRIEF.md"]
      ? "RESEARCH_BRIEF.md"
      : files["TASK_BRIEF.md"]
        ? "TASK_BRIEF.md"
        : fileNames[0]
    if (briefFile) openFileTab(briefFile)
  }

  const parsedSchema = useMemo(() => {
    if (templateMode !== "backend") return null
    try {
      return JSON.parse(files["schema.json"] || "{}") as {
        endpoint?: string
        method?: string
        requestExample?: Record<string, unknown>
        responseExample?: Record<string, unknown>
      }
    } catch {
      return null
    }
  }, [templateMode, files])

  return (
    <div
      className="modal-backdrop sandbox-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !generatingAi) onClose()
      }}
    >
      <section
        className="sandbox-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sandbox-task-title"
      >
        <header className="sandbox-header-bar">
          <div className="sandbox-header-copy">
            <div className="sandbox-meta-row">
              <span className="task-id">{task.id}</span>
              <span aria-hidden="true">·</span>
              <span className={`task-type-label is-${meta.type}`}>{meta.typeLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{task.suggested_owner}</span>
              <span aria-hidden="true">·</span>
              <span>Due {task.due_date}</span>
            </div>
            <h2 id="sandbox-task-title">{task.title}</h2>
            {task.description && (
              <p className="sandbox-task-desc">{task.description}</p>
            )}
          </div>

          <div className="sandbox-header-actions">
            {task.status !== "in_progress" && task.status !== "done" && (
              <button
                type="button"
                className="sandbox-board-btn"
                disabled={updatingStatus}
                onClick={() => onStatusChange("in_progress")}
              >
                <Play size={13} />
                Start task
              </button>
            )}
            {task.status !== "done" ? (
              <button
                type="button"
                className="sandbox-board-btn is-done"
                disabled={updatingStatus}
                onClick={() => onStatusChange("done")}
              >
                <Check size={13} />
                Mark done
              </button>
            ) : (
              <span className="sandbox-done-note">
                <Check size={13} /> Done on board
              </span>
            )}
            <button
              type="button"
              className="sandbox-close-btn"
              onClick={onClose}
              disabled={generatingAi}
              aria-label="Close sandbox"
            >
              <X size={17} />
            </button>
          </div>
        </header>

        <div className="sandbox-toolbar">
          <div className="sandbox-toolbar-left">
            {meta.type === "frontend" && (
              <div className="sandbox-template-switch" role="group" aria-label="Frontend template">
                <button
                  type="button"
                  className={templateMode === "react" ? "active" : ""}
                  onClick={() => handleSwitchTemplate("react")}
                >
                  React (Vite)
                </button>
                <button
                  type="button"
                  className={templateMode === "vanilla" ? "active" : ""}
                  onClick={() => handleSwitchTemplate("vanilla")}
                >
                  HTML / CSS / JS
                </button>
              </div>
            )}

            <button
              type="button"
              className="sandbox-ai-btn"
              onClick={() => void handleGenerateWithCohort()}
              disabled={generatingAi}
            >
              {generatingAi ? (
                <>
                  <LoaderCircle className="spin" size={13} />
                  Building starter…
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  Generate with @cohort
                </>
              )}
            </button>

            {isPreviewable && (
              <button
                type="button"
                className="sandbox-run-btn"
                onClick={handleRunPreview}
              >
                <Play size={12} />
                Run Preview
              </button>
            )}
          </div>

          <div className="sandbox-toolbar-right">
            <button
              type="button"
              className="sandbox-util-btn"
              onClick={handleCopyActiveFile}
            >
              <Copy size={13} />
              Copy file
            </button>
            <button
              type="button"
              className="sandbox-util-btn"
              onClick={handleResetStarter}
            >
              <RotateCcw size={13} />
              Reset
            </button>
            <button
              type="button"
              className="sandbox-util-btn"
              onClick={handleDownloadBrief}
            >
              <Download size={13} />
              Brief
            </button>
            {isRunnableTemplate && codeSandboxParams && (
              <form
                action="https://codesandbox.io/api/v1/sandboxes/define"
                method="POST"
                target="_blank"
                className="codesandbox-form"
              >
                <input type="hidden" name="parameters" value={codeSandboxParams} />
                <button
                  type="submit"
                  className="sandbox-csb-btn"
                  title={
                    templateMode === "react"
                      ? "Open React/Vite project in CodeSandbox to install npm packages"
                      : templateMode === "backend"
                        ? "Open Node.js project in CodeSandbox to install npm packages"
                        : "Open project in CodeSandbox"
                  }
                >
                  <ExternalLink size={13} />
                  Open in CodeSandbox
                </button>
              </form>
            )}
            {isRunnableTemplate && stackBlitzProject && (
              <form
                action="https://stackblitz.com/run"
                method="POST"
                target="_blank"
                className="codesandbox-form"
              >
                <input type="hidden" name="project[title]" value={stackBlitzProject.title} />
                <input
                  type="hidden"
                  name="project[description]"
                  value={stackBlitzProject.description}
                />
                <input type="hidden" name="project[template]" value={stackBlitzProject.template} />
                {Object.entries(stackBlitzProject.files).map(([filePath, content]) => (
                  <input
                    key={filePath}
                    type="hidden"
                    name={`project[files][${filePath}]`}
                    value={content}
                  />
                ))}
                <button
                  type="submit"
                  className="sandbox-sb-btn"
                  title="Open project in StackBlitz WebContainer"
                >
                  <Zap size={13} />
                  Open in StackBlitz
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="sandbox-notice-stack">
          <div className="sandbox-limit-notice" role="note">
            <Info size={13} className="shrink-0" />
            <span>
              In-app preview cannot install npm packages or VS Code extensions.{" "}
              {isRunnableTemplate
                ? "Use Open in CodeSandbox or Open in StackBlitz for real npm dependency installs."
                : "Download or copy the brief to continue locally."}
            </span>
          </div>
          {isPythonTask && (
            <div className="sandbox-python-notice" role="note">
              <Info size={13} className="shrink-0" />
              <span>
                Run Python locally or in a full IDE; browser sandbox has limited extension support
              </span>
            </div>
          )}
        </div>

        <div
          className={`sandbox-workbench ${!showExplorer ? "no-explorer" : ""} ${!showPreviewPane ? "no-preview" : ""}`}
        >
          <nav className="sandbox-activity-bar" aria-label="Workspace panels">
            <button
              type="button"
              className={showExplorer ? "active" : ""}
              aria-label="Toggle file explorer"
              aria-pressed={showExplorer}
              title="Explorer"
              onClick={() => setShowExplorer((v) => !v)}
            >
              <Files size={16} />
            </button>
            <button
              type="button"
              className={showPreviewPane ? "active" : ""}
              aria-label="Toggle preview pane"
              aria-pressed={showPreviewPane}
              title={isPreviewable ? "Live Preview" : "Run Path & Brief"}
              onClick={() => setShowPreviewPane((v) => !v)}
            >
              <PanelRight size={16} />
            </button>
            <button
              type="button"
              className={activeFile.endsWith(".md") ? "active" : ""}
              aria-label="Open task brief"
              title="Open Task Brief"
              onClick={handleOpenBriefTab}
            >
              <FileText size={16} />
            </button>
          </nav>

          {showExplorer && (
            <aside className="sandbox-explorer" aria-label="Sandbox file explorer">
              <div className="sandbox-explorer-title">EXPLORER</div>
              <div className="sandbox-explorer-folder">
                <ChevronDown size={13} />
                <FolderOpen size={13} />
                <span>cohort-{task.id}</span>
              </div>
              <div className="sandbox-explorer-list" role="list">
                {fileNames.map((fileName) => {
                  const isModified =
                    starterSnapshot[fileName] !== undefined &&
                    files[fileName] !== starterSnapshot[fileName]
                  return (
                    <button
                      key={fileName}
                      type="button"
                      role="listitem"
                      className={`sandbox-explorer-item ${
                        activeFile === fileName ? "active" : ""
                      }`}
                      onClick={() => openFileTab(fileName)}
                    >
                      <span className="sandbox-file-ext">{getFileExtensionTag(fileName)}</span>
                      <span className="sandbox-file-name">{fileName}</span>
                      {isModified && (
                        <span className="sandbox-file-dirty" aria-label="Modified">
                          M
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </aside>
          )}

          <div className="sandbox-editor-pane">
            <div className="sandbox-editor-tabs" role="tablist" aria-label="Open editor tabs">
              {openTabs.map((fileName) => {
                const isModified =
                  starterSnapshot[fileName] !== undefined &&
                  files[fileName] !== starterSnapshot[fileName]
                return (
                  <div
                    key={fileName}
                    className={`sandbox-editor-tab ${
                      activeFile === fileName ? "active" : ""
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeFile === fileName}
                      className="sandbox-tab-trigger"
                      onClick={() => openFileTab(fileName)}
                    >
                      <FileCode2 size={12} />
                      <span>{fileName}</span>
                      {isModified && <span className="sandbox-tab-dot" aria-hidden="true" />}
                    </button>
                    {openTabs.length > 1 && (
                      <button
                        type="button"
                        className="sandbox-tab-close"
                        aria-label={`Close ${fileName}`}
                        onClick={() => closeFileTab(fileName)}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="sandbox-breadcrumb">
              <span>cohort-{task.id}</span>
              <span aria-hidden="true">›</span>
              <strong>{activeFile}</strong>
              <span className="sandbox-breadcrumb-meta">{lineCount} lines</span>
            </div>

            <div className="sandbox-editor-surface">
              <div
                ref={gutterRef}
                className="sandbox-line-gutter"
                aria-hidden="true"
              >
                {Array.from({ length: lineCount }, (_, idx) => {
                  const ln = idx + 1
                  return (
                    <div
                      key={ln}
                      className={`sandbox-line-num ${
                        cursorPos.line === ln ? "active" : ""
                      }`}
                    >
                      {ln}
                    </div>
                  )
                })}
              </div>
              <textarea
                ref={editorRef}
                className="sandbox-code-editor"
                value={activeContent}
                onChange={(event) => {
                  const nextValue = event.target.value
                  setFiles((prev) => ({ ...prev, [activeFile]: nextValue }))
                  updateCursorPos(event.target)
                }}
                onClick={(event) => updateCursorPos(event.currentTarget)}
                onKeyUp={(event) => updateCursorPos(event.currentTarget)}
                onSelect={(event) => updateCursorPos(event.currentTarget)}
                onKeyDown={handleEditorKeyDown}
                onScroll={(event) => {
                  if (gutterRef.current) {
                    gutterRef.current.scrollTop = event.currentTarget.scrollTop
                  }
                }}
                spellCheck={false}
                aria-label={`Code editor for ${activeFile}`}
              />
            </div>

            {previewResult.compileError && (
              <div className="sandbox-compile-error" role="alert">
                {previewResult.compileError}
              </div>
            )}
          </div>

          <div
            className={`sandbox-preview-pane ${!showPreviewPane ? "desktop-hidden" : ""}`}
            aria-label="Sandbox preview"
          >
            <div className="sandbox-preview-head">
              <span>
                {isPreviewable
                  ? "Live Preview"
                  : templateMode === "backend"
                    ? "API Contract & Run Path"
                    : "Brief & Deliverable Path"}
              </span>
              {isPreviewable && (
                <button
                  type="button"
                  className="sandbox-run-btn"
                  onClick={handleRunPreview}
                >
                  <Play size={12} />
                  Run Preview
                </button>
              )}
            </div>

            {isPreviewable ? (
              <iframe
                key={`${templateMode}-${previewNonce}`}
                title={`Live preview for ${task.title}`}
                className="sandbox-preview-iframe"
                sandbox="allow-scripts"
                srcDoc={previewResult.html}
              />
            ) : templateMode === "backend" ? (
              <div className="sandbox-non-ui-preview">
                <div className="sb-no-preview-note" role="note">
                  <Info size={14} className="shrink-0" />
                  <span>
                    Live preview isn’t available for backend tasks in the browser. Click{" "}
                    <strong>Open in CodeSandbox</strong> or <strong>Open in StackBlitz</strong>{" "}
                    to run this Node.js starter with npm dependencies, or test locally using the
                    endpoint and <code>curl</code> command below.
                  </span>
                </div>
                <div className="sb-api-card">
                  <div className="sb-api-line">
                    <span className="sb-method">{parsedSchema?.method || "POST"}</span>
                    <code>{parsedSchema?.endpoint || `/api/${task.id}`}</code>
                  </div>
                  <p className="sb-api-note">
                    Run path: use <strong>Open in CodeSandbox</strong> or{" "}
                    <strong>Open in StackBlitz</strong> to boot <code>index.js</code>, or copy{" "}
                    <code>handler.ts</code> into your Next.js API routes.
                  </p>
                  <pre className="sb-curl-block">
                    {`curl -X ${parsedSchema?.method || "POST"} http://localhost:3000${parsedSchema?.endpoint || `/api/${task.id}`} \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(parsedSchema?.requestExample || { input: "test" })}'`}
                  </pre>
                </div>
                <div className="sb-brief-card">
                  {renderBriefPreviewLines(files["TASK_BRIEF.md"] || "")}
                </div>
              </div>
            ) : (
              <div className="sandbox-non-ui-preview">
                <div className="sb-no-preview-note" role="note">
                  <Info size={14} className="shrink-0" />
                  <span>
                    Live preview isn’t available for research and brief tasks. Use the rendered
                    brief below, <strong>Brief</strong> (download), or <strong>Copy file</strong>
                    {isRunnableTemplate ? (
                      <>
                        {" "}
                        (or <strong>Open in CodeSandbox</strong> /{" "}
                        <strong>Open in StackBlitz</strong> for JS/Node starters)
                      </>
                    ) : null}{" "}
                    as your run path.
                  </span>
                </div>
                <div className="sb-brief-card">
                  {renderBriefPreviewLines(
                    files[activeFile]?.endsWith(".md")
                      ? files[activeFile]
                      : files["RESEARCH_BRIEF.md"] || files["TASK_BRIEF.md"] || ""
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <footer className="sandbox-statusbar">
          <div className="sandbox-statusbar-left">
            <span className="sandbox-status-accent">{getTemplateStatusLabel(templateMode)}</span>
            <span>{fileNames.length} files</span>
            <span>Board: {task.status.replace("_", " ")}</span>
          </div>
          <div className="sandbox-statusbar-right">
            <span>
              Ln {cursorPos.line}, Col {cursorPos.col}
            </span>
            <span>Spaces: 2</span>
            <span>UTF-8</span>
            <span>{getLanguageLabelForFile(activeFile)}</span>
          </div>
        </footer>
      </section>
    </div>
  )
}
