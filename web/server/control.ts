import { documentOf, documentRef, isMarkdown, pathWithin } from '../shared/documents.ts'
import { isAnswer, pageProblem } from '../shared/answers.ts'
import { limitNote } from '../shared/githubLimit.ts'
import type { DiffFile, Project, Session, Stack, Worktree } from '../shared/types.ts'
import { isAside } from '../shared/quotes.ts'
import type { Notice } from '../shared/notices.ts'
import { BRIEF_LINES } from '../shared/brief.ts'
import { reviewName, reviewOf, reviewRef, reviewTarget, WINDOW_KINDS, WINDOWS, windowStatus, type Artifact, type Screen, type SpaceWindow, type Workspace as Space } from '../shared/spaces.ts'

/**
 * What an agent may do to the app itself: the things the sidebar does, by name instead of by
 * click. Every operation resolves what was named and then calls the route the sidebar calls, so
 * nothing here can do what a click could not. No worktree, session, branch, project or file is deleted,
 * and no pull request is created or landed.
 */
export interface Workspace {
  projects: Project[]
  worktrees: Worktree[]
  sessions: Session[]
  stacks: Stack[]
  running: string[]
  /** Sessions with a request waiting for the person. */
  asking: string[]
  spaces: Space[]
  artifacts: Artifact[]
}

export interface ControlContext {
  workspace: () => Workspace
  /** The app's own HTTP API; rejects with the route's error text. */
  call: (method: string, path: string, body?: unknown) => Promise<any>
  /** The session asking, when it is one of the app's own. */
  sessionID: string | null
  /** A workspace's board as an agent reads it. */
  boardText: (space: Space) => string
  /** The screen of a workspace the person looked at last. */
  lookingAt: (spaceID: string) => string | null
}

type Arguments = Record<string, unknown>

export interface ControlOperation {
  name: string
  /** Only looks: free in every access mode. Everything else is asked about first unless the session has full access. */
  readOnly?: true
  /** Changes only the project map, never code or sessions: free in every access mode too. */
  mapOnly?: true
  /** Free for these arguments only: an artifact without a command runs nothing. */
  freeWhen?: (args: Arguments, context: ControlContext) => boolean
  description: string
  inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[] }
  run: (args: Arguments, context: ControlContext) => Promise<unknown>
}

const MAIN_FOLDER = 'main'
const text = (description: string) => ({ type: 'string', description })
const flag = (description: string) => ({ type: 'boolean', description })
/** What was given for a text argument, or null for nothing. A number counts as its digits: it is never quietly dropped or taken to mean "mine". */
const given = (value: unknown): string | null => (value === undefined || value === null ? null : String(value).trim() || null)

/** Finds what was named: an id, the start of one, or a name nothing else shares. */
export function pick<T extends { id: string }>(
  kind: string, reference: unknown, items: T[], names: (item: T) => Array<string | null | undefined>, current?: T,
): T {
  const wanted = given(reference)?.toLowerCase()
  if (!wanted) {
    if (current) return current
    throw new Error(`Say which ${kind}: nothing is current outside one of the app's own sessions.`)
  }
  const matches = items.filter((item) => item.id === wanted
    || (wanted.length >= 4 && item.id.startsWith(wanted))
    || names(item).some((name) => name?.toLowerCase() === wanted))
  if (matches.length === 1) return matches[0]
  if (!matches.length) throw new Error(`No ${kind} matches "${reference}". ${['workspace', 'window', 'artifact', 'card'].includes(kind) ? 'list_workspaces' : 'list_workspace'} shows what there is.`)
  const listed = matches.map((item) => `${names(item)[0]} (${item.id.slice(0, 8)})`).join(', ')
  throw new Error(`"${reference}" matches ${matches.length} ${kind}s: ${listed}. Use the id.`)
}

/** Everything a reference can be resolved against, with what is current for the caller. */
function scope(context: ControlContext) {
  const workspace = context.workspace()
  const session = workspace.sessions.find((candidate) => candidate.id === context.sessionID)
  const worktree = workspace.worktrees.find((candidate) => candidate.id === session?.worktreeID)
  const project = workspace.projects.find((candidate) => candidate.id === worktree?.projectID)
    ?? (workspace.projects.length === 1 ? workspace.projects[0] : undefined)
  return {
    workspace,
    session: (reference: unknown) => pick('session', reference, workspace.sessions, (item) => [item.title], session),
    worktree: (reference: unknown) =>
      pick('worktree', reference, workspace.worktrees, (item) => [item.name, item.branch, item.path], worktree),
    project: (reference: unknown) => pick('project', reference, workspace.projects, (item) => [item.name, item.path], project),
    stack: (reference: unknown) => pick('stack', reference, workspace.stacks, (item) => [item.name],
      workspace.stacks.find((candidate) => worktree && candidate.layers.includes(worktree.id))),
  }
}

function describeWorktree(workspace: Workspace, worktree: Worktree) {
  return {
    id: worktree.id, name: worktree.name, branch: worktree.branch, base: worktree.baseBranch, path: worktree.path,
    folder: worktree.group ?? MAIN_FOLDER, main: worktree.isMain, pinned: !!worktree.isPinned, archived: !!worktree.isArchived,
    sessions: workspace.sessions.filter((session) => session.worktreeID === worktree.id && !isAside(session)).map((session) => ({
      id: session.id, title: session.title, engine: session.engine,
      pinned: session.isPinned, archived: session.isArchived, running: workspace.running.includes(session.id),
    })),
  }
}

export function describeWorkspace(workspace: Workspace, sessionID: string | null) {
  const current = workspace.sessions.find((session) => session.id === sessionID)
  return {
    current: current ? { session: current.id, worktree: current.worktreeID } : null,
    projects: workspace.projects.map((project) => ({
      id: project.id, name: project.name, path: project.path, folders: project.worktreeGroups,
      stacks: workspace.stacks.filter((stack) => stack.projectID === project.id)
        .map((stack) => ({ id: stack.id, name: stack.name, base: stack.base, layers: stack.layers })),
      worktrees: workspace.worktrees.filter((worktree) => worktree.projectID === project.id)
        .map((worktree) => describeWorktree(workspace, worktree)),
    })),
  }
}

/** The folder a worktree is about to go into, made first if it is new; its name is whatever the app registered it as. */
async function folderNamed(context: ControlContext, project: Project, wanted: string): Promise<string> {
  if (wanted === MAIN_FOLDER || project.worktreeGroups.includes(wanted)) return wanted
  return (await context.call('POST', `/api/project/${project.id}/group`, { name: wanted })).name
}

const SESSION = text('Session id, start of an id, or its exact title. Omit for the session you are in.')
const WORKTREE = text('Worktree id, start of an id, or its exact name, branch or path. Omit for the worktree you are in.')
const PROJECT = text('Project id, name or path. Omit for the project you are in, or when there is only one.')
const STACK = text('Stack id or name. Omit for the stack your worktree is a layer of.')

export const CONTROL_OPERATIONS: ControlOperation[] = [
  {
    name: 'list_workspace',
    readOnly: true,
    description: 'Lists every project, folder, stack, worktree and session in the orchestrator with their ids, and which session and worktree you are in. Call it before changing anything. '
      + 'The other orchestrator tools change things: unless this session has full access, the person is shown each change and it waits for their yes.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, context) => describeWorkspace(context.workspace(), context.sessionID),
  },
  {
    name: 'update_session',
    description: 'Renames, pins, archives or moves a session. worktree moves the session to another worktree: its transcript goes with it, '
      + 'and its agent starts a new thread there on the next turn, handed the recent conversation (not the tool results). '
      + 'A session whose turn is running (your own, when you ask) moves when that turn ends.',
    inputSchema: { type: 'object', properties: {
      session: SESSION, title: text('New title.'), pinned: flag('Pin or unpin.'), archived: flag('Archive or restore.'),
      worktree: text('Worktree to move the session to: id, name, branch or path.'),
    } },
    run: async (args, context) => {
      const within = scope(context)
      const session = within.session(args.session)
      const patch: Arguments = {}
      const title = given(args.title)
      if (title) patch.title = title
      if (typeof args.pinned === 'boolean') patch.isPinned = args.pinned
      if (typeof args.archived === 'boolean') patch.isArchived = args.archived
      const target = given(args.worktree) ? within.worktree(args.worktree) : null
      if (target) patch.worktreeID = target.id
      if (!Object.keys(patch).length) throw new Error('Nothing to change: give title, pinned, archived or worktree.')
      const from = within.workspace.worktrees.find((candidate) => candidate.id === session.worktreeID)
      const updated: Session = await context.call('PATCH', `/api/session/${session.id}`, patch)
      return {
        id: updated.id, title: updated.title, worktree: updated.worktreeID, pinned: updated.isPinned, archived: updated.isArchived,
        // A session with a turn running stays with it until the turn ends.
        ...(target && updated.worktreeID !== target.id
          ? { note: `This session moves to ${target.name} when its turn ends; until then it keeps running in ${from!.path}.` } : {}),
      }
    },
  },
  {
    name: 'update_worktree',
    description: 'Renames, pins or archives a worktree, moves it to another folder, renames its branch, changes the branch it is measured against, or repoints it at another checkout of the same repository.',
    inputSchema: { type: 'object', properties: {
      worktree: WORKTREE, name: text('New display name.'), pinned: flag('Pin or unpin.'), archived: flag('Archive or restore.'),
      folder: text('Sidebar folder to move it into; "main" is the default one. Created if it does not exist. Moves the directory on disk, so only for a worktree with no turn running in it: not the one you are in.'),
      branch: text('New name for its branch.'), base_branch: text('Branch its review is measured against.'),
      path: text('Absolute path of another existing checkout of the same repository to point this worktree at. Nothing on disk moves. Only for a worktree with no turn running in it: not the one you are in.'),
    } },
    run: async (args, context) => {
      const within = scope(context)
      const worktree = within.worktree(args.worktree)
      const patch: Arguments = {}
      for (const [argument, field] of [['name', 'name'], ['base_branch', 'baseBranch'], ['path', 'path']]) {
        const value = given(args[argument])
        if (value) patch[field] = value
      }
      if (typeof args.pinned === 'boolean') patch.isPinned = args.pinned
      if (typeof args.archived === 'boolean') patch.isArchived = args.archived
      const folder = given(args.folder)
      const branch = given(args.branch)
      if (!Object.keys(patch).length && !folder && !branch) {
        throw new Error('Nothing to change: give name, pinned, archived, folder, branch, base_branch or path.')
      }
      if (patch.path && folder) throw new Error('Give path or folder, not both: repointing moves nothing on disk, filing moves the directory.')
      // Refused here, before anything is renamed or a folder made for a move that cannot happen yet.
      const busy = within.workspace.sessions.some((session) => session.worktreeID === worktree.id && within.workspace.running.includes(session.id))
      if (busy && folder) throw new Error('A turn is running in this worktree: its directory can be moved once the turn ends')
      const was = worktree.path   // the record is the app's own and changes under us
      // Refused before anything changes, so a folder is not made for a move that cannot happen.
      if (folder && worktree.isMain) throw new Error("A project's own checkout stays where it is: it cannot be moved to a folder.")
      if (Object.keys(patch).length) await context.call('PATCH', `/api/worktree/${worktree.id}`, patch)
      if (folder) {
        const project = within.workspace.projects.find((candidate) => candidate.id === worktree.projectID)!
        await context.call('POST', `/api/worktree/${worktree.id}/move`, { group: await folderNamed(context, project, folder) })
      }
      if (branch) await context.call('POST', `/api/worktree/${worktree.id}/branch`, { rename: branch })
      const after = context.workspace()
      const described = describeWorktree(after, after.worktrees.find((candidate) => candidate.id === worktree.id)!)
      return patch.path && described.path !== was
        ? { ...described, note: `The checkout at ${was} is still on disk and is no longer in the sidebar.` }
        : described
    },
  },
  {
    name: 'create_session',
    description: 'Adds a session to a worktree, or to a project\'s main checkout. from_claude_session starts it off an existing Claude Code conversation '
      + '(by its name or id, see list_claude_sessions): its history shows in the new session, and the first message branches from it, leaving it as it was.',
    inputSchema: { type: 'object', properties: {
      worktree: WORKTREE, project: text('Project id, name or path: the session goes in its main checkout. Use instead of worktree.'),
      title: text('Title for the new session.'), from_claude_session: text('A Claude Code conversation\'s name or id to start from.'),
    } },
    run: async (args, context) => {
      const within = scope(context)
      const project = given(args.project) && !given(args.worktree) ? within.project(args.project) : null
      const worktree = project ? within.workspace.worktrees.find((entry) => entry.projectID === project.id && entry.isMain)! : within.worktree(args.worktree)
      const from = given(args.from_claude_session)
      let session: Session = await context.call('POST', `/api/worktree/${worktree.id}/session`, from ? { fromClaude: from } : undefined)
      const title = given(args.title)
      if (title) session = await context.call('PATCH', `/api/session/${session.id}`, { title })
      return { id: session.id, title: session.title, worktree: worktree.id }
    },
  },
  {
    name: 'create_worktree',
    description: 'Creates a worktree with a session in it. With no branch a new branch is generated from the base.',
    inputSchema: { type: 'object', properties: {
      project: PROJECT, name: text('Display name.'), branch: text('Branch to create.'),
      base: text('Branch to start from; the project\'s current branch when omitted.'), folder: text('Sidebar folder; "main" when omitted.'),
    } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const folder = await folderNamed(context, project, given(args.folder) ?? MAIN_FOLDER)
      const created = await context.call('POST', `/api/project/${project.id}/worktree`, {
        name: given(args.name) ?? undefined,
        branch: given(args.branch) ?? undefined,
        base: given(args.base) ?? undefined,
        group: folder,
      })
      return { worktree: describeWorktree({ ...context.workspace(), sessions: [created.session] }, created.worktree) }
    },
  },
  {
    name: 'manage_folder',
    description: 'Creates, renames or removes a sidebar folder of a project. Renaming moves its worktrees on disk, so it waits until no turn runs in any of them; only an empty folder can be removed.',
    inputSchema: { type: 'object', required: ['action', 'name'], properties: {
      project: PROJECT, action: { type: 'string', enum: ['create', 'rename', 'remove'] },
      name: text('The folder.'), new_name: text('Its new name, for rename.'),
    } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const name = given(args.name)
      if (!name) throw new Error('Say which folder: give name.')
      if (args.action === 'create') return context.call('POST', `/api/project/${project.id}/group`, { name })
      // Only a folder the project has: the name goes into a path, and must never lead anywhere else in the app.
      if (!project.worktreeGroups.includes(name)) throw new Error(`No folder named "${name}". There is: ${project.worktreeGroups.join(', ')}.`)
      const folder = `/api/project/${project.id}/group/${encodeURIComponent(name)}`
      if (args.action === 'remove') return context.call('DELETE', folder)
      if (args.action !== 'rename') throw new Error('action is one of: create, rename, remove.')
      const renamed = given(args.new_name)
      if (!renamed) throw new Error('Give new_name to rename a folder.')
      return context.call('PATCH', folder, { name: renamed })
    },
  },
  {
    name: 'manage_stack',
    description: 'Works with stacks of worktrees: create (a new stack and its first layer), add_layer (a new worktree on top), rename, update (merge each layer into the one above it, and push the layers that track a remote), remove_layer (a worktree leaves the stack and is kept), dissolve (the stack goes, its worktrees stay).',
    inputSchema: { type: 'object', required: ['action'], properties: {
      action: { type: 'string', enum: ['create', 'add_layer', 'rename', 'update', 'remove_layer', 'dissolve'] },
      project: PROJECT, stack: STACK, name: text('New name, for rename.'), worktree: text('The layer to take out, for remove_layer.'),
    } },
    run: async (args, context) => {
      const within = scope(context)
      if (args.action === 'create') return context.call('POST', `/api/project/${within.project(args.project).id}/stack`)
      const stack = within.stack(args.stack)
      switch (args.action) {
        case 'add_layer': return context.call('POST', `/api/stack/${stack.id}/layer`)
        case 'update': return context.call('POST', `/api/stack/${stack.id}/update`)
        case 'dissolve': return context.call('DELETE', `/api/stack/${stack.id}`)
        case 'rename': return context.call('PATCH', `/api/stack/${stack.id}`, { name: args.name })
        case 'remove_layer': return context.call('DELETE', `/api/stack/${stack.id}/layer/${within.worktree(args.worktree).id}`)
        default: throw new Error('action is one of: create, add_layer, rename, update, remove_layer, dissolve.')
      }
    },
  },
]

const FOLDER = text('A folder on the map: its id, or its exact title.')
const ITEM = text('Anything on the map: a folder or node id (list_board shows them), or the exact title of one.')

/** A thing on the map by id or title; `kinds` narrows to folders or nodes. */
function onBoard(board: any, reference: unknown, what: string, kinds: 'folders' | 'nodes' | 'any' = 'any'): { id: string } {
  const items = [...(kinds === 'nodes' ? [] : board.regions), ...(kinds === 'folders' ? [] : board.nodes)] as Array<{ id: string; title: string }>
  return pick(what, reference, items, (item) => [item.title])
}

CONTROL_OPERATIONS.push(
  {
    name: 'list_board',
    readOnly: true,
    description: 'The project\'s map: folders (regions, nested through parent), the nodes in them (sessions, pull requests, notes, presentations) with ids, titles and positions, and the links between them. Worktree folders and session nodes mirror the project and cannot be removed here. Call it before changing the map.',
    inputSchema: { type: 'object', properties: { project: PROJECT } },
    run: async (args, context) => context.call('GET', `/api/project/${scope(context).project(args.project).id}/board`),
  },
  {
    name: 'update_board',
    mapOnly: true,
    description: 'Changes the project\'s map. action: add_folder (title; folder = the folder to put it in; color), rename_folder (folder, title), '
      + 'color_folder (folder, color), collapse_folder / expand_folder (folder), remove_folder (folder; residents "keep" lifts what is inside out, "remove" drops notes and presentations), '
      + 'move (item, x, y on the board), resize (folder, w, h), add_note (title, text, folder), update_note (item; title and/or text), remove_node (item: a note, presentation or PR node), '
      + 'connect (from, to, label), disconnect (from, to).',
    inputSchema: { type: 'object', required: ['action'], properties: {
      action: { type: 'string', enum: ['add_folder', 'rename_folder', 'color_folder', 'collapse_folder', 'expand_folder', 'remove_folder', 'move', 'resize', 'add_note', 'update_note', 'remove_node', 'connect', 'disconnect'] },
      project: PROJECT, folder: FOLDER, item: ITEM, from: ITEM, to: ITEM,
      title: text('A title.'), text: text('A note\'s text.'), color: text('A CSS colour, for example #5b9ad8.'), label: text('What a link means.'),
      residents: { type: 'string', enum: ['keep', 'remove'] },
      x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' },
    } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const board = await context.call('GET', `/api/project/${project.id}/board`)
      const change = (op: string, body: Record<string, unknown>) => context.call('POST', `/api/project/${project.id}/board`, { op, ...body })
      const folder = (reference: unknown) => onBoard(board, reference, 'folder', 'folders').id
      switch (args.action) {
        case 'add_folder': return change('add_region', { title: given(args.title), color: given(args.color), parent: given(args.folder) ? folder(args.folder) : null })
        case 'rename_folder': return change('update_region', { id: folder(args.folder), title: given(args.title) })
        case 'color_folder': return change('update_region', { id: folder(args.folder), color: given(args.color) })
        case 'collapse_folder': return change('update_region', { id: folder(args.folder), collapsed: true })
        case 'expand_folder': return change('update_region', { id: folder(args.folder), collapsed: false })
        case 'remove_folder': return change('remove_region', { id: folder(args.folder), residents: args.residents })
        case 'move': {
          const target = onBoard(board, args.item, 'item')
          const op = board.regions.some((region: any) => region.id === target.id) ? 'move_region' : 'move_node'
          return change(op, { id: target.id, x: args.x, y: args.y })
        }
        case 'resize': return change('resize_region', { id: folder(args.folder), w: args.w, h: args.h })
        case 'add_note': return change('add_note', { title: given(args.title), text: given(args.text), region: given(args.folder) ? folder(args.folder) : null })
        case 'update_note': return change('update_node', { id: onBoard(board, args.item, 'node', 'nodes').id, title: given(args.title), text: given(args.text) })
        case 'remove_node': return change('remove_node', { id: onBoard(board, args.item, 'node', 'nodes').id })
        case 'connect': return change('connect', { from: onBoard(board, args.from, 'item').id, to: onBoard(board, args.to, 'item').id, label: given(args.label) })
        case 'disconnect': return change('disconnect', { from: onBoard(board, args.from, 'item').id, to: onBoard(board, args.to, 'item').id })
        default: throw new Error('action is one of: add_folder, rename_folder, color_folder, collapse_folder, expand_folder, remove_folder, move, resize, add_note, update_note, remove_node, connect, disconnect.')
      }
    },
  },
  {
    name: 'add_presentation',
    mapOnly: true,
    description: 'Puts a presentation on the map, wired to your session; it plays by itself, frame after frame. Give either slides (markdown each: tables, mermaid, '
      + 'short code, file references like src/app.py:12) or, for anything that happens in steps (a flow, a lifecycle, where a value goes, what changes when), a scene: '
      + 'boxes on a 4-column grid, links between them, and frames. Each frame has a title of at most 12 words, an optional one-sentence text, the boxes shown, '
      + 'the links drawn ("from>to"), marks (ok, bad, warn), changed details, a focus box, and chips: named tags such as "password A" that travel to the box '
      + 'named. Build up: each frame shows what the last showed plus one thing. Split a long answer into 2 to 4 presentations by idea, all with the same group. '
      + 'Every frame loops forever, so a paused frame still shows what moves where: drawn links carry running dashes and a travelling dot, the boxes in '
      + 'show light up one after another in that order, and a chip that changed box replays its trip. So list show in the order things happen, draw the links '
      + 'the movement takes, and move a chip whenever a value goes somewhere. A frame where nothing is drawn and no chip moves is a still picture: avoid it.',
    inputSchema: { type: 'object', required: ['title'], properties: {
      project: PROJECT, title: text('The presentation\'s title, a few words.'),
      slides: { type: 'array', items: { type: 'string' }, description: 'One markdown text per slide. Leave out when giving a scene.' },
      scene: { type: 'object', description: 'An animated scene.', required: ['boxes', 'frames'], properties: {
        boxes: { type: 'array', items: { type: 'object', required: ['id', 'col', 'row', 'title'], properties: {
          id: text('A short id.'), col: { type: 'integer', description: '0 to 3.' }, row: { type: 'integer', description: '0 to 5.' },
          span: { type: 'integer', description: 'Columns wide, 1 by default.' }, kicker: text('A small label above the title: what kind of thing it is.'),
          title: text('A few words.'), detail: text('One short line.') } } },
        links: { type: 'array', items: { type: 'object', required: ['from', 'to'], properties: { from: text('Box id.'), to: text('Box id.'), label: text('A word or two.') } } },
        frames: { type: 'array', items: { type: 'object', required: ['title', 'show'], properties: {
          title: text('At most 12 words; `code` is fine.'), text: text('One sentence.'),
          show: { type: 'array', items: { type: 'string' }, description: 'Box ids on screen.' },
          links: { type: 'array', items: { type: 'string' }, description: 'Links drawn, as "from>to".' },
          marks: { type: 'object', additionalProperties: { type: 'string', enum: ['ok', 'bad', 'warn'] } },
          changed: { type: 'object', additionalProperties: { type: 'string' }, description: 'Box id to its new detail line.' },
          focus: text('The box this frame is about.'),
          chips: { type: 'object', additionalProperties: { type: 'string' }, description: 'Chip name to the box it sits on now.' } } } },
      } },
      group: text('Presentations with the same group play together as tabs.'),
      folder: text('The folder to put it in; the worktree you are in when omitted.'),
    } },
    run: async (args, context) => {
      const within = scope(context)
      const project = within.project(args.project)
      const board = await context.call('GET', `/api/project/${project.id}/board`)
      const session = within.workspace.sessions.find((candidate) => candidate.id === context.sessionID)
      const region = given(args.folder) ? onBoard(board, args.folder, 'folder', 'folders').id : session ? `worktree:${session.worktreeID}` : null
      return context.call('POST', `/api/project/${project.id}/board`, {
        op: 'add_presentation', title: given(args.title), slides: args.slides, scene: args.scene, group: given(args.group), region,
        from: session ? `session:${session.id}` : undefined,
      })
    },
  },
)

/** Another session than the caller's: telling yourself something, or stopping yourself, is never what was meant. */
function other(context: ControlContext, reference: unknown, verb: string) {
  if (!given(reference)) throw new Error(`Say which session to ${verb}: it cannot be the one you are in.`)
  const session = scope(context).session(reference)
  if (session.id === context.sessionID) throw new Error(`That is the session you are in; you cannot ${verb} it from here.`)
  return session
}
const SIGNS: Record<string, string> = { addition: '+', deletion: '-' }
const NUMBER = (description: string) => ({ type: 'integer', description })

CONTROL_OPERATIONS.push(
  {
    name: 'read_session',
    readOnly: true,
    description: 'Reads another session\'s conversation: its last messages and tool calls, newest last, each cut to 2000 characters.',
    inputSchema: { type: 'object', properties: { session: SESSION, last: NUMBER('How many items, 30 by default, at most 200.') } },
    run: async (args, context) => {
      const session = scope(context).session(args.session)
      const items = await context.call('GET', `/api/transcript/${session.id}`) as Array<{ role: string; text: string; toolName?: string; toolOutput?: string; timestamp: number }>
      const last = Math.min(200, Math.max(1, Number(args.last) || 30))
      return { session: session.id, title: session.title, total: items.length, items: items.slice(-last).map((item) => ({
        role: item.role, ...(item.toolName ? { tool: item.toolName } : {}), text: item.text.slice(0, 2000),
        ...(item.toolOutput ? { output: item.toolOutput.slice(0, 2000) } : {}), at: new Date(item.timestamp).toISOString(),
      })) }
    },
  },
  {
    name: 'session_activity',
    readOnly: true,
    description: 'What a session is doing right now: whether a turn runs, the tools in flight, its background commands and subagents.',
    inputSchema: { type: 'object', properties: { session: SESSION } },
    run: async (args, context) => context.call('GET', `/api/session/${scope(context).session(args.session).id}/activity`),
  },
  {
    name: 'list_running',
    readOnly: true,
    description: 'Every turn running across the app, with its session, worktree, tools in flight, background work and processes.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, context) => context.call('GET', '/api/tasks'),
  },
  {
    name: 'send_message',
    description: 'Sends a message to another session, as the person would type it. It starts a turn there, or waits in its queue, or steers a running turn, as that session is set to.',
    inputSchema: { type: 'object', required: ['session', 'text'], properties: { session: SESSION, text: text('The message.') } },
    run: async (args, context) => {
      const session = other(context, args.session, 'message')
      const message = given(args.text)
      if (!message) throw new Error('Give the message as text.')
      await context.call('POST', `/api/session/${session.id}/send`, { text: message })
      return { sent: true, session: session.id, title: session.title }
    },
  },
  {
    name: 'stop_session',
    description: 'Stops the turn another session is running, as its Stop button does. Its background work goes on.',
    inputSchema: { type: 'object', required: ['session'], properties: { session: SESSION } },
    run: async (args, context) => {
      const session = other(context, args.session, 'stop')
      await context.call('POST', `/api/session/${session.id}/stop`, {})
      return { stopped: session.id }
    },
  },
  {
    name: 'retire_session',
    description: 'Ends another session\'s agent process and everything it still runs in the background; its next message starts it again and resumes the thread.',
    inputSchema: { type: 'object', required: ['session'], properties: { session: SESSION } },
    run: async (args, context) => {
      const session = other(context, args.session, 'retire')
      await context.call('POST', `/api/session/${session.id}/retire`, {})
      return { retired: session.id }
    },
  },
  {
    name: 'worktree_changes',
    readOnly: true,
    description: 'What changed in a worktree, as the review panel shows it: the files with lines added and removed, or one file\'s diff when file is given. '
      + 'scope: uncommitted (default), staged, branch (against its base), turn (the last agent turn).',
    inputSchema: { type: 'object', properties: {
      worktree: WORKTREE, scope: { type: 'string', enum: ['uncommitted', 'staged', 'branch', 'turn'] }, file: text('One file, as a path inside the worktree.'),
    } },
    run: async (args, context) => {
      const worktree = scope(context).worktree(args.worktree)
      const kind = given(args.scope) ?? 'uncommitted'
      const diff = await context.call('GET', `/api/diff?path=${encodeURIComponent(worktree.path)}&scope=${encodeURIComponent(kind)}`) as { files: DiffFile[]; base: string | null }
      const file = given(args.file)
      if (file) {
        const found = diff.files.find((entry) => entry.path === file)
        if (!found) throw new Error(`${file} has no changes in scope ${kind}.`)
        return { path: found.path, status: found.status, diff: found.hunks.map((hunk) => [hunk.header, ...hunk.lines.map((line) => (SIGNS[line.kind] ?? ' ') + line.text)].join('\n')).join('\n') }
      }
      return { worktree: worktree.id, scope: kind, base: diff.base, files: diff.files.map((entry) => ({ path: entry.path, status: entry.status, added: entry.added, removed: entry.removed })) }
    },
  },
  {
    name: 'list_pull_requests',
    readOnly: true,
    description: 'The project\'s open pull requests, as the Pull Requests tab lists them, with the worktree each is checked out in.',
    inputSchema: { type: 'object', properties: { project: PROJECT } },
    run: async (args, context) => context.call('GET', `/api/prs?project=${scope(context).project(args.project).id}`),
  },
  {
    name: 'open_pull_request',
    description: 'Opens a pull request in the app: checks it out in its own worktree with a session in it. '
      + 'mode: checkout (default) just opens it, review starts a reviewer session on it, autofix starts a session that fixes its review comments and CI.',
    inputSchema: { type: 'object', required: ['number'], properties: {
      project: PROJECT, number: NUMBER('The pull request number.'), mode: { type: 'string', enum: ['checkout', 'review', 'autofix'] },
    } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const number = Number(args.number)
      if (!Number.isInteger(number) || number < 1) throw new Error('number is the pull request number, like 42.')
      const route = { checkout: '/api/pr/worktree', review: '/api/pr/review', autofix: '/api/pr/autofix' }[given(args.mode) ?? 'checkout']
      if (!route) throw new Error('mode is checkout, review or autofix.')
      return context.call('POST', route, { projectID: project.id, prNumber: number })
    },
  },
  {
    name: 'create_project',
    description: 'Makes a new project: a folder with this name in the projects folder (~/Projects), a git repository with a first commit, added to the app with its main checkout.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: text('The folder\'s name, like my-tool.') } },
    run: async (args, context) => {
      const created = await context.call('POST', '/api/project/new', { name: given(args.name) })
      const main = context.workspace().worktrees.find((entry) => entry.projectID === created.id && entry.isMain)
      return { project: created.id, path: created.path, worktree: main!.id }   // a new project always has its main checkout
    },
  },
  {
    name: 'list_claude_sessions',
    readOnly: true,
    description: 'Claude Code conversations on this Mac, from any app or terminal, newest first: id, name, first message and folder. query narrows by name, id or first message; '
      + 'project keeps the ones held in any checkout of that project, however old.',
    inputSchema: { type: 'object', properties: { query: text('Part of a name, an id or a first message.'), project: text('Project id, name or path.') } },
    run: async (args, context) => {
      const asked = new URLSearchParams()
      if (given(args.query)) asked.set('q', given(args.query)!)
      if (given(args.project)) asked.set('project', scope(context).project(args.project).id)
      return context.call('GET', `/api/claude-sessions?${asked}`)
    },
  },
  {
    name: 'import_claude_sessions',
    description: 'Brings Claude Code conversations into a workspace as sessions: their history shows, nothing runs, and the first message to one branches from it and leaves the original as it was.',
    inputSchema: { type: 'object', required: ['conversations'], properties: {
      workspace: text('Workspace id, start of an id, or its title. Omit for the workspace your session is in.'),
      conversations: { type: 'array', items: { type: 'string' }, description: 'Conversation ids or exact names, from list_claude_sessions.' },
    } },
    run: async (args, context) => {
      const { sessions } = await context.call('POST', `/api/workspace/${spaceOf(context, args.workspace).id}/import`, { conversations: args.conversations })
      return (sessions as Session[]).map((session) => ({ id: session.id, title: session.title, worktree: session.worktreeID }))
    },
  },
  {
    name: 'add_project',
    description: 'Adds a folder on this Mac as a project, with its main checkout; a folder that is not a git repository becomes one. Removing a project is left to the person.',
    inputSchema: { type: 'object', required: ['path'], properties: { path: text('The folder\'s absolute path.') } },
    run: async (args, context) => {
      const path = given(args.path)
      if (!path || !path.startsWith('/')) throw new Error('path is the folder\'s absolute path.')
      return context.call('POST', '/api/project', { path })
    },
  },
  {
    name: 'get_settings',
    readOnly: true,
    description: 'The app\'s settings: the map, Spaces and visual answers switches, the defaults new sessions take, and where worktrees go.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, context) => context.call('GET', '/api/settings'),
  },
  {
    name: 'update_settings',
    description: 'Turns the map (mapMode), Spaces (spacesMode, which wins over the map) or visual answers (visualAnswers) on or off for the whole app. Changing visual answers restarts each Claude session\'s process at its next message.',
    inputSchema: { type: 'object', properties: {
      mapMode: flag('The map in place of the sidebar.'), spacesMode: flag('Workspaces of screens and windows in place of both.'), visualAnswers: flag('Tables, diagrams and presentations instead of prose.'),
    } },
    run: async (args, context) => {
      const patch: Arguments = {}
      for (const key of ['mapMode', 'spacesMode', 'visualAnswers']) if (typeof args[key] === 'boolean') patch[key] = args[key]
      if (!Object.keys(patch).length) throw new Error('Give mapMode, spacesMode or visualAnswers as true or false.')
      const settings = await context.call('PUT', '/api/settings', patch)
      return { mapMode: !!settings.mapMode, spacesMode: !!settings.spacesMode, visualAnswers: !!settings.visualAnswers }
    },
  },
)

// ---- Spaces: workspaces, their boards, artifacts and screens --------------------------------------

const SPACE = text('Workspace id, start of an id, or its title. Omit for the workspace your session is in.')
const SCREEN = text('A screen: its number (1 is the first), title or id, or "here" for the one the person is looking at. Omit for the screen your own window is on.')

/** The workspace named, else the caller's own, else the project's only one. */
function spaceOf(context: ControlContext, reference: unknown): Space {
  const within = scope(context)
  const mine = within.workspace.sessions.find((session) => session.id === context.sessionID)?.workspaceID
  const current = within.workspace.spaces.find((space) => space.id === mine)
  if (!given(reference) && !current) {
    const project = within.project(undefined)
    const spaces = within.workspace.spaces.filter((space) => space.projectID === project.id && !space.archived)
    if (spaces.length === 1) return spaces[0]
    throw new Error(`Say which workspace: ${project.name} has ${spaces.length}. list_workspaces shows them.`)
  }
  return pick('workspace', reference, within.workspace.spaces, (space) => [space.title], current)
}

/** The screens the caller's own window is on. */
const ownScreens = (context: ControlContext, space: Space) =>
  space.screens.filter((screen) => screen.windows.some((window) => window.kind === 'session' && window.ref === context.sessionID))

/** A screen by name; "here" is the person's, and none is the caller's own: on several, the one the person is at. */
const screenOf = (context: ControlContext, space: Space, reference: unknown): Screen => {
  const wanted = given(reference)
  const here = space.screens.find((entry) => entry.id === context.lookingAt(space.id))
  if (!wanted) {
    const own = ownScreens(context, space)
    return own.find((entry) => entry === here) ?? own[0] ?? here ?? space.screens[0]
  }
  if (wanted.toLowerCase() === 'here') {
    if (!here) throw new Error(`The person has not looked at ${space.title} since the app started: name the screen.`)
    return here
  }
  const screen = space.screens[Number(wanted) - 1] ?? space.screens.find((entry) => entry.id === wanted || entry.title.toLowerCase() === wanted.toLowerCase())
  if (!screen) throw new Error(`No screen "${wanted}" in ${space.title}: there are ${space.screens.map((entry, index) => `${index + 1} ${entry.title}`).join(', ')}.`)
  return screen
}

const titleOfWindow = (context: ControlContext, window: SpaceWindow): string => {
  const { sessions, artifacts, worktrees } = context.workspace()
  const target = window.kind === 'review' ? reviewOf(window.ref) : null
  if (window.kind === 'document') return documentOf(window.ref)!.path
  return target ? `Review ${reviewName(target)}` : [...sessions, ...artifacts].find((thing) => thing.id === window.ref)?.title
    ?? [WINDOWS[window.kind].name, worktrees.find((worktree) => worktree.id === window.ref)?.name].filter(Boolean).join(' ')
}
const WINDOW = 'its id, its title as list_workspaces has it, its kind when only one is of that kind, or "me" for your own'
const windowOf = (context: ControlContext, space: Space, reference: unknown): SpaceWindow => {
  const windows = space.screens.flatMap((screen) => screen.windows)
  const mine = given(reference)?.toLowerCase() === 'me' ? ownScreens(context, space).flatMap((screen) => screen.windows).find((window) => window.ref === context.sessionID) : null
  return mine ?? pick('window', reference, windows, (window) => [titleOfWindow(context, window), window.kind, window.kind === 'review' ? window.ref : null])
}

/** A markdown file by its path: absolute in any checkout of the project, else in the caller's own, else in the project's. */
function documentNamed(context: ControlContext, space: Space, reference: unknown): string {
  const path = given(reference)
  if (!path || !isMarkdown(path)) throw new Error('item is the path of a markdown file (.md).')
  const { workspace } = scope(context)
  const checkouts = workspace.worktrees.filter((worktree) => worktree.projectID === space.projectID)
  const own = workspace.sessions.find((session) => session.id === context.sessionID)?.worktreeID
  const home = path.startsWith('/')
    ? checkouts.sort((a, b) => b.path.length - a.path.length).find((worktree) => path.startsWith(`${worktree.path}/`))   // the innermost
    : checkouts.find((worktree) => worktree.id === own) ?? checkouts.find((worktree) => worktree.isMain)
  const inside = home && pathWithin('', path.startsWith('/') ? path.slice(home.path.length + 1) : path)
  if (!inside) throw new Error(`${path} is in no checkout of this project.`)
  return documentRef(home.id, inside)
}

/** What a review is asked to show: a checkout, which has its uncommitted changes too, or a branch or pull request straight from git. */
function reviewed(context: ControlContext, space: Space, reference: unknown): string {
  const wanted = given(reference)
  if (!wanted) return scope(context).worktree(undefined).id
  const checkouts = context.workspace().worktrees.filter((worktree) => worktree.projectID === space.projectID && !worktree.isArchived)
  const named = checkouts.filter((worktree) => worktree.id === wanted || (wanted.length >= 8 && worktree.id.startsWith(wanted)) || [worktree.name, worktree.branch, worktree.path].includes(wanted))
  const target = reviewTarget(wanted)
  if (named.length === 1) return named[0].id
  if (!target) throw new Error('Say what to review: a pull request (#12 or its address), a branch, base...branch, or a worktree.')
  return reviewRef(target)
}
/** What a review compares, from the route its window reads. */
async function compared(context: ControlContext, space: Space, ref: string, fresh: boolean) {
  const { projects, worktrees } = context.workspace()
  const checkout = worktrees.find((worktree) => worktree.id === ref)
  const path = checkout?.path ?? projects.find((project) => project.id === space.projectID)!.path
  const scoped = checkout?.isMain ? 'uncommitted' : 'branch'
  const diff = await context.call('GET', `/api/diff?path=${encodeURIComponent(path)}&scope=${scoped}${checkout ? '' : `&at=${encodeURIComponent(ref)}`}${fresh ? '&fresh=1' : ''}`) as { files: DiffFile[]; base: string | null; of?: { branch: string; title: string | null } }
  return {
    showing: checkout ? checkout.name : reviewName(reviewOf(ref)!), branch: diff.of?.branch ?? checkout?.branch, base: diff.base, ...(diff.of?.title ? { title: diff.of.title } : {}),
    files: diff.files.map((file) => ({ path: file.path, status: file.status, added: file.added, removed: file.removed })),
  }
}

const artifactOf = (context: ControlContext, reference: unknown) =>
  pick('artifact', reference, context.workspace().artifacts, (artifact) => [artifact.title])

/** The screen something new goes on: a new one when asked for, else the one named or the caller's own. */
async function landOn(context: ControlContext, space: Space, args: Arguments): Promise<[Space, Screen]> {
  if (!given(args.new_screen)) return [space, screenOf(context, space, args.screen)]
  const made = (await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'add_screen', title: given(args.new_screen) })).workspace as Space
  return [made, made.screens.at(-1)!]
}

function describeArtifact(artifact: Artifact) {
  return {
    id: artifact.id, title: artifact.title, description: artifact.description, command: artifact.command, every: artifact.every, view: artifact.view,
    watcher: artifact.watcherID, ...(artifact.last ? { last: { ok: artifact.last.ok, at: new Date(artifact.last.at).toISOString() } } : {}),
  }
}

CONTROL_OPERATIONS.push(
  {
    name: 'list_workspaces',
    readOnly: true,
    description: 'The project\'s Spaces workspaces: each one\'s manager, cards per column, screens with the windows on them (what each is, its status), which screen yours is on (yours) and which the person is looking at (here), and its live artifacts.',
    inputSchema: { type: 'object', properties: { project: PROJECT } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const { workspaces, artifacts } = await context.call('GET', `/api/project/${project.id}/spaces`)
      const { sessions, running, asking } = context.workspace()
      const facts = { running: (id: string) => running.includes(id), asking: (id: string) => asking.includes(id), unread: () => 'idle' as const, artifact: (id: string) => (artifacts as Artifact[]).find((artifact) => artifact.id === id) }
      return (workspaces as Space[]).map((space) => ({
        id: space.id, title: space.title, ...(space.archived ? { archived: true } : {}), manager: sessions.find((session) => session.id === space.managerID)?.title,
        cards: Object.fromEntries(['todo', 'doing', 'review', 'done'].map((column) => [column, space.cards.filter((card) => card.column === column).length])),
        screens: space.screens.map((screen, index) => ({ number: index + 1, title: screen.title, ...(ownScreens(context, space).includes(screen) ? { yours: true } : {}), ...(context.lookingAt(space.id) === screen.id ? { here: true } : {}),
          windows: screen.windows.map((window) => ({ id: window.id, kind: window.kind, title: titleOfWindow(context, window), status: windowStatus(window, facts), ...(window.ref ? { shows: reviewOf(window.ref) ? window.ref : window.ref.slice(0, 8) } : {}), ...(window.url ? { url: window.url } : {}), x: window.x, y: window.y, w: window.w, h: window.h })) })),
        artifacts: (artifacts as Artifact[]).filter((artifact) => artifact.workspaceID === space.id).map(describeArtifact),
      }))
    },
  },
  {
    name: 'workspace_board',
    readOnly: true,
    description: 'The workspace\'s board, the memory shared by its sessions: every card by column with who works on it and its one-line status, and the artifacts. Read it before starting work.',
    inputSchema: { type: 'object', properties: { workspace: SPACE } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const artifacts = context.workspace().artifacts.filter((artifact) => artifact.workspaceID === space.id)
      return `${context.boardText(space)}\nArtifacts (${artifacts.length})${artifacts.map((artifact) => `\n- [${artifact.id.slice(0, 8)}] ${artifact.title}${artifact.command ? ` (every ${artifact.every}s)` : ' (written by an agent)'}`).join('')}`
    },
  },
  {
    name: 'set_card',
    mapOnly: true,
    description: 'Makes a card on the workspace board, or changes one (card = its id). column: todo, doing, review, done. detail is a one-line status. session is who works on it ("none" for nobody).',
    inputSchema: { type: 'object', properties: {
      workspace: SPACE, card: text('The card\'s id or the start of it; omit to make a new card.'), title: text('The card\'s title.'),
      detail: text('One line: where it stands.'), column: { type: 'string', enum: ['todo', 'doing', 'review', 'done'] }, session: SESSION,
    } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const card = given(args.card) ? pick('card', args.card, space.cards, (entry) => [entry.title]) : null
      const owner = given(args.session)
      const patch = {
        ...(card ? { id: card.id } : {}), ...(given(args.title) ? { title: given(args.title) } : {}), ...(args.detail !== undefined ? { detail: String(args.detail) } : {}),
        ...(given(args.column) ? { column: given(args.column) } : {}),
        ...(owner ? { sessionID: owner.toLowerCase() === 'none' ? null : scope(context).session(owner).id } : {}),
      }
      const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'set_card', card: patch, by: context.sessionID ?? 'agent' })
      const made = card ? (workspace as Space).cards.find((entry) => entry.id === card.id)! : (workspace as Space).cards.at(-1)!
      return { card: made.id, column: made.column, title: made.title }
    },
  },
  {
    name: 'set_brief',
    mapOnly: true,
    description: 'Rewrites the workspace\'s brief, the five lines the person reads to get back into this work: goal, where it stands now, what is running (sub-sessions and jobs, with their state), '
      + 'what needs the person (questions, approvals, reviews; "nothing" when nothing does), and the next step. One short sentence each. A line left out keeps what it said.',
    inputSchema: { type: 'object', properties: {
      workspace: SPACE, goal: text('The goal, in one line.'), now: text('Where it stands now.'), running: text('What is running, with each one\'s state.'),
      needs: text('What needs the person, or "nothing".'), next: text('The next step.'),
    } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const brief = Object.fromEntries(BRIEF_LINES.filter(([key]) => args[key] !== undefined).map(([key]) => [key, String(args[key])]))
      if (!Object.keys(brief).length) throw new Error('Give at least one of goal, now, running, needs and next.')
      const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'set_brief', brief })
      return { brief: (workspace as Space).brief }
    },
  },
  {
    name: 'create_workspace',
    mapOnly: true,
    description: 'Makes a Spaces workspace in a project: one piece of work the person asked for (never a topic made ahead of time), with its own master session, board, screens and artifacts.',
    inputSchema: { type: 'object', required: ['title'], properties: { project: PROJECT, title: text('The piece of work, like "Fix the flaky upload test".') } },
    run: async (args, context) => {
      const project = scope(context).project(args.project)
      const { workspace } = await context.call('POST', `/api/project/${project.id}/workspace`, { title: given(args.title) })
      return { id: workspace.id, title: workspace.title, manager: workspace.managerID }
    },
  },
  {
    name: 'arrange_screen',
    mapOnly: true,
    description: 'Changes a workspace\'s screens and the windows on them, when asked to. action: move_window (window, x, y, w, h in percent of the screen; what is left out stays), '
      + 'close_window (window), send_window (window, screen = where to, the one the person is looking at when left out; it is moved, not copied), raise_window (window: in front on its screen), add_screen (title), rename_screen (screen, title), remove_screen (screen; its windows go to the screen beside it). list_workspaces gives window ids and places.',
    inputSchema: { type: 'object', required: ['action'], properties: {
      action: { type: 'string', enum: ['move_window', 'close_window', 'send_window', 'raise_window', 'add_screen', 'rename_screen', 'remove_screen'] },
      workspace: SPACE, window: text(`A window: ${WINDOW}.`), screen: text('A screen: its number, title or id, or "here" for the one the person is looking at.'), title: text('A screen\'s title.'),
      x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' },
    } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const change = async (body: Record<string, unknown>) => {
        const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, body)
        return { workspace: space.id, screens: (workspace as Space).screens.map((screen) => ({ id: screen.id, title: screen.title, windows: screen.windows.length })) }
      }
      const window = () => windowOf(context, space, args.window)
      const screen = () => {
        if (!given(args.screen)) throw new Error('Say which screen.')
        return screenOf(context, space, args.screen)
      }
      switch (args.action) {
        case 'move_window': {
          const { id, x, y, w, h } = window()
          const asked = Object.fromEntries(['x', 'y', 'w', 'h'].filter((key) => typeof args[key] === 'number').map((key) => [key, args[key]]))
          return change({ op: 'move_window', id, x, y, w, h, ...asked })
        }
        case 'close_window': return change({ op: 'close_window', id: window().id })
        case 'send_window': return change({ op: 'window_to_screen', id: window().id, screenID: screenOf(context, space, given(args.screen) ?? 'here').id })
        case 'raise_window': return change({ op: 'raise_window', id: window().id })
        case 'add_screen': return change({ op: 'add_screen', title: given(args.title) })
        case 'rename_screen': return change({ op: 'rename_screen', id: screen().id, title: given(args.title) })
        case 'remove_screen': return change({ op: 'remove_screen', id: screen().id })
        default: throw new Error('action is one of: move_window, close_window, send_window, raise_window, add_screen, rename_screen, remove_screen.')
      }
    },
  },
  {
    name: 'add_artifact',
    // Content is free; a command, or a watcher other than the caller, asks first.
    freeWhen: (args) => !given(args.command) && (!given(args.watcher) || given(args.watcher)!.toLowerCase() === 'me'),
    description: 'Puts a live artifact in a workspace and on a screen. With command: a shell command the app re-runs every `every` seconds while someone looks at it; print JSON (an array of objects '
      + 'becomes a table, numbers a chart, {"value": n} a number tracked over time) or columns as CLIs print them. Without command: you write it with update_artifact (markdown or html); '
      + 'watcher "me" makes this session the one asked to refresh it. A command, or another session as watcher, asks the person first unless this session has full access. '
      + 'GitHub\'s hourly limit is shared by everything on this machine: for the project\'s pull requests read `curl -s "$SLOPERATOR_PULLS_URL"` (JSON, key `prs`: the 60 last updated, which the app keeps fresh) rather than gh, '
      + 'and give any other GitHub command 300 seconds or more.',
    inputSchema: { type: 'object', required: ['title'], properties: {
      workspace: SPACE, title: text('Short title.'), description: text('What it shows, in a sentence.'), command: text('Shell command; runs in the worktree given, else the project\'s checkout.'),
      worktree: WORKTREE, every: NUMBER('Seconds between runs while it is on screen; 0 for only when asked. 60 by default with a command; without one, only when asked.'),
      view: { type: 'string', enum: ['auto', 'table', 'chart', 'number', 'text', 'markdown', 'html'] }, content: text('Markdown or html, for an artifact without a command.'),
      watcher: text('"me", or a session that refreshes it when asked.'), screen: SCREEN,
      beside: text('An artifact id: the new window goes beside that artifact\'s window, on its screen (a detour beside the answer it came from).'),
    } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const within = scope(context)
      const watcher = given(args.watcher)
      const body = {
        title: given(args.title), description: given(args.description) ?? '', command: given(args.command),
        ...(given(args.worktree) ? { worktreeID: within.worktree(args.worktree).id } : {}),
        ...(args.every !== undefined ? { every: args.every } : {}), ...(given(args.view) ? { view: given(args.view) } : {}),
        ...(args.content !== undefined ? { content: String(args.content) } : {}),
        ...(watcher ? { watcherID: watcher.toLowerCase() === 'me' ? within.session(undefined).id : within.session(watcher).id } : {}),
        screenID: screenOf(context, space, args.screen).id, ...(given(args.beside) ? { besideID: artifactOf(context, given(args.beside)).id } : {}),
      }
      const { artifact } = await context.call('POST', `/api/workspace/${space.id}/artifact`, body)
      return describeArtifact(artifact)
    },
  },
  {
    name: 'update_artifact',
    // Title and description are what a watcher is told to write: changing them asks, like a command.
    freeWhen: (args) => !given(args.command) && args.title === undefined && args.description === undefined,
    description: 'Changes an artifact: its content (markdown or html, for one without a command), title, description, view, interval or command. A new command, title or description asks the person first unless this session has full access. '
      + 'route: for an answer window, where its last ask went ("edited in place", "new chapter", "new window", "sent to <sub-session>").',
    inputSchema: { type: 'object', required: ['artifact'], properties: {
      artifact: text('Artifact id, start of one, or its title.'), content: text('Markdown or html.'), title: text('Title.'), description: text('What it shows.'),
      view: { type: 'string', enum: ['auto', 'table', 'chart', 'number', 'text', 'markdown', 'html'] }, every: NUMBER('Seconds between runs.'), command: text('Shell command.'),
      route: text('Where an answer window\'s last ask went.'),
    } },
    run: async (args, context) => {
      const artifact = artifactOf(context, args.artifact)
      const body: Record<string, unknown> = {}
      for (const key of ['content', 'title', 'description', 'view', 'command', 'route']) if (args[key] !== undefined) body[key] = String(args[key])
      // An answer window's page is held to the same rules as append_chapter, so the person can read it collapsed.
      const problem = body.content !== undefined && isAnswer(artifact) && (body.view ?? artifact.view) === 'html' ? pageProblem(artifact.content, String(body.content)) : null
      if (problem) throw new Error(`${problem} Nothing was written: call update_artifact again with that fixed.`)
      if (args.every !== undefined) body.every = args.every
      const { artifact: changed } = await context.call('PATCH', `/api/artifact/${artifact.id}`, body)
      return describeArtifact(changed)
    },
  },
  {
    name: 'append_chapter',
    freeWhen: () => true,
    description: 'Answers an unrelated or additive ask in an answer window: adds one chapter at the end of its page, numbered after the last, and closes the earlier chapters without changing them. '
      + 'It answers the ask, as update_artifact does; use update_artifact only to refine the page in place. It is rejected, with what to change, when the title is a topic instead of a headline, '
      + 'the TL;DR is long, or the html is a wall of text (a paragraph over 350 characters, three paragraphs in a row, or over 1,200 characters with no table, list or SVG).',
    inputSchema: { type: 'object', required: ['artifact', 'title', 'tldr', 'html'], properties: {
      artifact: text('Artifact id, start of one, or its title.'),
      title: text('3-12 words stating the conclusion, so it reads collapsed ("Socket dies silently, heartbeat fixes it"); no number.'),
      tldr: text('The answer in one or two sentences, at most 240 characters; shown as a callout at the top.'),
      html: text('The breakdown, visual first: tables, lists, inline SVG, <div class="callout">; short paragraphs only as glue.'),
    } },
    run: async (args, context) => {
      const artifact = artifactOf(context, args.artifact)
      const { artifact: changed, chapter } = await context.call('POST', `/api/artifact/${artifact.id}/chapter`, { title: String(args.title ?? ''), tldr: String(args.tldr ?? ''), html: String(args.html ?? '') })
      return { chapter, ...describeArtifact(changed) }
    },
  },
  {
    name: 'read_asks',
    readOnly: true,
    description: 'The window index and the person\'s own words: every window of a workspace that was asked in, in the order asked, with each ask (and the words it quoted), '
      + 'where it went (route), and its version count; plus the workspace\'s other artifacts by title. Read it before working on any window, so you know what the person asked everywhere.',
    inputSchema: { type: 'object', properties: { workspace: SPACE } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const { artifacts } = await context.call('GET', `/api/project/${space.projectID}/spaces`) as { artifacts: Artifact[] }
      const here = artifacts.filter((artifact) => artifact.workspaceID === space.id)
      const asks = here.flatMap((artifact) => (artifact.asks ?? []).map((ask) => ({ at: ask.at, window: artifact.id, title: artifact.title, said: ask.text, ...(ask.quote ? { quoted: ask.quote } : {}) })))
      return {
        asks: asks.sort((a, b) => a.at - b.at).map(({ at, ...ask }) => ({ at: new Date(at).toISOString(), ...ask })),
        windows: here.map((artifact) => ({ id: artifact.id, title: artifact.title, ...(artifact.route ? { route: artifact.route } : {}), versions: artifact.versions?.length ?? 0, ...(artifact.command ? { command: artifact.command } : {}) })),
      }
    },
  },
  {
    name: 'remove_artifact',
    mapOnly: true,
    description: 'Removes an artifact and its windows.',
    inputSchema: { type: 'object', required: ['artifact'], properties: { artifact: text('Artifact id, start of one, or its title.') } },
    run: async (args, context) => {
      const artifact = artifactOf(context, args.artifact)
      await context.call('DELETE', `/api/artifact/${artifact.id}`)
      return { removed: artifact.id }
    },
  },
  {
    name: 'open_review',
    mapOnly: true,
    description: 'Opens a review window: the changes of a branch, a pull request or a worktree, file by file. A branch or pull request is read straight from git (base...branch), so it needs no worktree and none is made; '
      + 'it is read-only and shows what is committed. of: a pull request as #12 or its address, a branch, base...branch to compare with another base, or a worktree (its uncommitted work shows too). '
      + 'window: a review window that is open already, to show this in it instead of opening another: what "repurpose", "in that window" or "show me X instead" mean. Returns the files changed.',
    inputSchema: { type: 'object', required: ['of'], properties: {
      workspace: SPACE, of: text('#12, a pull request\'s address, a branch, base...branch, or a worktree.'), window: text(`An open review window to reuse: ${WINDOW}.`),
      screen: SCREEN, new_screen: text('Title of a new screen to put it on.'),
    } },
    run: async (args, context) => {
      let space = spaceOf(context, args.workspace)
      if (!given(args.of)) throw new Error('Say what to review: a pull request (#12 or its address), a branch, base...branch, or a worktree.')
      const ref = reviewed(context, space, args.of)
      const reused = given(args.window) ? windowOf(context, space, args.window) : null
      if (reused && reused.kind !== 'review') throw new Error(`${titleOfWindow(context, reused)} is a ${reused.kind} window: only a review window can show another review.`)
      const shown = await compared(context, space, ref, true)   // first: what is not there opens no window
      if (reused) {
        const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'show_in_review', id: reused.id, ref })
        const screen = (workspace as Space).screens.find((entry) => entry.windows.some((window) => window.id === reused.id))!
        return { window: reused.id, screen: screen.title, ...shown }
      }
      let screen: Screen
      [space, screen] = await landOn(context, space, args)
      const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'place', kind: 'review', ref, screenID: screen.id })
      const window = (workspace as Space).screens.find((entry) => entry.id === screen.id)!.windows.find((entry) => entry.kind === 'review' && entry.ref === ref)!
      return { window: window.id, screen: screen.title, ...shown }
    },
  },
  {
    name: 'notify',
    mapOnly: true,
    description: 'Tells the person something right now, wherever they are in the app and outside it: a toast, a dot on your window and screen, and a line in their list of notifications that leads back to you. '
      + 'For a turn that goes on: a step they wait for is done, something went wrong, or a choice they can make while you work. The end of your turn and your questions are told by themselves: do not repeat them, and do not use this to report progress nobody asked for.',
    inputSchema: { type: 'object', required: ['title'], properties: {
      title: text('What happened, in a few words.'), body: text('One or two sentences: the result itself, not that there is one.'),
      kind: { type: 'string', enum: ['note', 'long', 'question', 'error'], description: 'note (the default), long (a long job is done), question (you want an answer), error (something failed).' },
    } },
    run: async (args, context) => {
      const { notice } = await context.call('POST', '/api/notices', { kind: given(args.kind) ?? 'note', title: args.title, body: args.body, sessionID: context.sessionID }) as { notice: Notice }
      return { told: true, ...(notice.read ? { note: 'The person is looking at this session right now, so nothing more was shown.' } : {}) }
    },
  },
  {
    name: 'read_window',
    // A terminal holds what the person typed and what it printed, keys included.
    freeWhen: (args, context) => { try { return windowOf(context, spaceOf(context, args.workspace), args.window).kind !== 'terminal' } catch { return true } },
    description: `Reads what a window shows. ${WINDOW_KINDS.filter((kind) => WINDOWS[kind].reads !== 'nothing').map((kind) => `${kind}: ${WINDOWS[kind].reads}`).join('; ')}.`,
    inputSchema: { type: 'object', required: ['window'], properties: { workspace: SPACE, window: text(`A window: ${WINDOW}.`) } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const window = windowOf(context, space, args.window)
      const contract = WINDOWS[window.kind]
      const said = { window: window.id, kind: window.kind, title: titleOfWindow(context, window), can: contract.does }
      switch (window.kind) {
        case 'session': return { ...said, ...await runControl('read_session', { session: window.ref, last: 10 }, context) as object }
        case 'board': return { ...said, board: context.boardText(space) }
        case 'artifact': {
          const artifact = artifactOf(context, window.ref)
          return { ...said, ...describeArtifact(artifact), ...(artifact.last?.until ? { note: `${limitNote(artifact.last.until, Date.now())}; shows what it printed before` } : {}), shows: (artifact.command ? artifact.last?.output ?? '' : artifact.content).slice(0, 8000) }
        }
        case 'review': return { ...said, ...await compared(context, space, window.ref!, false) }
        case 'terminal': return { ...said, ...await context.call('GET', `/api/worktree/${window.ref}/terminal-text`) as object }
        case 'document': {
          const { worktreeID, path } = documentOf(window.ref)!
          const file = `${scope(context).worktree(worktreeID).path}/${path}`
          const { text: written } = await context.call('GET', `/api/file?path=${encodeURIComponent(file)}`) as { text: string }
          return { ...said, path: file, shows: written.slice(0, 20_000), ...(written.length > 20_000 ? { note: `The first 20000 of ${written.length} characters: read the file for the rest.` } : {}) }
        }
        case 'files': return { ...said, path: scope(context).worktree(window.ref).path }
        case 'browser': return { ...said, url: window.url ?? null }
        default: return { ...said, shows: contract.reads }
      }
    },
  },
  {
    name: 'place_window',
    mapOnly: true,
    description: `Puts a window on a workspace screen, where it covers least of what is there; the person moves it from there. kind, and what read_window gives you of it: ${WINDOW_KINDS.map((kind) => `${kind} (${WINDOWS[kind].reads})`).join(', ')}. `
      + 'item is the session (session), artifact (artifact) or worktree (terminal, files, review) it shows, for a review also a branch or pull request (open_review says more about it), or the http(s) address of a page (browser), or the path of a markdown file (document: a page that follows the file as it is written; a path from your own worktree, or an absolute one); the others need none: board, prs, usage, tasks, and the lists to pick from (sessions, worktrees, artifacts). new_screen makes a screen with that title first.',
    inputSchema: { type: 'object', required: ['kind'], properties: {
      workspace: SPACE, kind: { type: 'string', enum: WINDOW_KINDS }, item: text('What it shows.'), screen: SCREEN, new_screen: text('Title of a new screen to put it on.'),
    } },
    run: async (args, context) => {
      let space = spaceOf(context, args.workspace)
      const kind = given(args.kind)
      const within = scope(context)
      const ref = kind === 'session' ? within.session(args.item).id
        : kind === 'artifact' ? artifactOf(context, args.item).id
          : kind === 'review' ? reviewed(context, space, args.item)
            : kind === 'terminal' || kind === 'files' ? within.worktree(args.item).id
            : kind === 'document' ? documentNamed(context, space, args.item)
            : kind === 'board' ? space.id : null
      let screen: Screen
      [space, screen] = await landOn(context, space, args)
      const { workspace } = await context.call('POST', `/api/workspace/${space.id}/op`, { op: 'place', kind, ref, screenID: screen.id, ...(kind === 'browser' ? { url: given(args.item) } : {}) })
      return { workspace: workspace.id, screen: screen.title, windows: (workspace as Space).screens.find((entry) => entry.id === screen!.id)!.windows.length }
    },
  },
  {
    name: 'start_subsession',
    description: 'Starts a session in the workspace on a card: in the given worktree, a new worktree of its own (new_worktree), or the project\'s checkout. '
      + 'It gets a card in Doing (the card given, or a new one titled like it) and a small status window (its plan, and an ask box to it) on the screen yours is on; brief is its first message.',
    inputSchema: { type: 'object', required: ['title'], properties: {
      workspace: SPACE, title: text('What it works on; also its card\'s title.'), brief: text('Its first message: the task, with what it needs to know.'),
      worktree: WORKTREE, new_worktree: flag('A new worktree and branch of its own.'), card: text('An existing card to put it on.'),
      role: { type: 'string', enum: ['worker', 'watcher'] }, screen: SCREEN,
    } },
    run: async (args, context) => {
      const space = spaceOf(context, args.workspace)
      const card = given(args.card) ? pick('card', args.card, space.cards, (entry) => [entry.title]) : null
      const made = await context.call('POST', `/api/workspace/${space.id}/session`, {
        title: given(args.title), brief: given(args.brief), newWorktree: !!args.new_worktree, role: given(args.role) ?? 'worker', by: context.sessionID ?? 'agent',
        ...(given(args.worktree) ? { worktreeID: scope(context).worktree(args.worktree).id } : {}),
        ...(card ? { cardID: card.id } : {}), screenID: screenOf(context, space, args.screen).id,
      })
      return { session: made.session.id, title: made.session.title, card: made.cardID }
    },
  },
)

export const CONTROL_TOOLS = CONTROL_OPERATIONS.map((operation) => operation.name)

/** Runs one operation by name; rejects with words meant for whoever asked. */
export async function runControl(name: string, args: unknown, context: ControlContext): Promise<unknown> {
  const operation = CONTROL_OPERATIONS.find((candidate) => candidate.name === name)
  if (!operation) throw new Error(`No such operation: ${name}. There is: ${CONTROL_TOOLS.join(', ')}.`)
  const values = args && typeof args === 'object' && !Array.isArray(args) ? args as Arguments : {}
  return operation.run(values, context)
}
