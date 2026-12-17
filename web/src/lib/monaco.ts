import * as monaco from 'monaco-editor'
import { loader } from '@monaco-editor/react'
import { currentLook, editorTheme, onLook } from './theme.ts'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'

/**
 * Monaco is bundled with the app instead of fetched from a CDN at runtime: the review panel
 * must work offline and must not wait on a third-party host to render a diff.
 */
;(self as any).MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'typescript' || label === 'javascript') return new tsWorker()
    if (label === 'json') return new jsonWorker()
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker()
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker()
    return new editorWorker()
  },
}
loader.config({ monaco })

/** The one theme every editor is drawn in, redefined as the app's colours change. */
export const EDITOR_THEME = 'app'
const paint = () => { monaco.editor.defineTheme(EDITOR_THEME, editorTheme(currentLook())); monaco.editor.setTheme(EDITOR_THEME) }
paint()
onLook(paint)

export { monaco }
