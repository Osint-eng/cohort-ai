"use client"

import dynamic from "next/dynamic"
import { useEffect, useRef, useState } from "react"
import type { BeforeMount, OnMount } from "@monaco-editor/react"
import { getMonacoLanguageForFile } from "@/lib/task-sandbox"

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
})

type CursorPosition = {
  line: number
  col: number
}

export default function SandboxMonacoEditor({
  filePath,
  value,
  onChange,
  onCursorChange,
  onRunShortcut,
  ariaLabel,
}: {
  filePath: string
  value: string
  onChange: (next: string) => void
  onCursorChange?: (pos: CursorPosition) => void
  onRunShortcut?: () => void
  ariaLabel?: string
}) {
  const [isDark, setIsDark] = useState(false)
  const onCursorChangeRef = useRef(onCursorChange)
  const onRunShortcutRef = useRef(onRunShortcut)
  const cursorSubRef = useRef<{ dispose: () => void } | null>(null)

  onCursorChangeRef.current = onCursorChange
  onRunShortcutRef.current = onRunShortcut

  useEffect(() => {
    const root = document.documentElement
    const syncTheme = () => setIsDark(root.classList.contains("dark"))
    syncTheme()
    const observer = new MutationObserver(syncTheme)
    observer.observe(root, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    return () => {
      cursorSubRef.current?.dispose()
      cursorSubRef.current = null
    }
  }, [])

  const handleBeforeMount: BeforeMount = (monaco) => {
    const tsLang = monaco.languages.typescript
    if (!tsLang) return
    tsLang.javascriptDefaults.setCompilerOptions({
      target: tsLang.ScriptTarget.ESNext,
      allowNonTsExtensions: true,
      allowJs: true,
      jsx: tsLang.JsxEmit.React,
    })
    tsLang.typescriptDefaults.setCompilerOptions({
      target: tsLang.ScriptTarget.ESNext,
      allowNonTsExtensions: true,
      jsx: tsLang.JsxEmit.React,
    })
    tsLang.javascriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    })
    tsLang.typescriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    })
  }

  const handleMount: OnMount = (editor, monaco) => {
    const initialPos = editor.getPosition()
    if (initialPos) {
      onCursorChangeRef.current?.({
        line: initialPos.lineNumber,
        col: initialPos.column,
      })
    }
    cursorSubRef.current?.dispose()
    cursorSubRef.current = editor.onDidChangeCursorPosition((event) => {
      onCursorChangeRef.current?.({
        line: event.position.lineNumber,
        col: event.position.column,
      })
    })
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onRunShortcutRef.current?.()
    })
  }

  const fallbackTextarea = (
    <div className="sandbox-monaco-loading">
      <div className="sandbox-monaco-loading-badge">Loading Monaco editor…</div>
      <textarea
        className="sandbox-code-fallback"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        aria-label={ariaLabel || `Code editor for ${filePath}`}
      />
    </div>
  )

  return (
    <div className="sandbox-monaco-wrap">
      <MonacoEditor
        height="100%"
        width="100%"
        path={filePath}
        language={getMonacoLanguageForFile(filePath)}
        value={value}
        theme={isDark ? "vs-dark" : "vs"}
        loading={fallbackTextarea}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
        onChange={(nextValue) => onChange(nextValue ?? "")}
        options={{
          minimap: { enabled: false },
          fontSize: 12,
          lineHeight: 20,
          fontFamily:
            "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          tabSize: 2,
          insertSpaces: true,
          automaticLayout: true,
          scrollBeyondLastLine: false,
          wordWrap: "off",
          renderLineHighlight: "line",
          lineNumbersMinChars: 3,
          glyphMargin: false,
          folding: true,
          padding: { top: 10, bottom: 10 },
          ariaLabel: ariaLabel || `Code editor for ${filePath}`,
        }}
      />
    </div>
  )
}
