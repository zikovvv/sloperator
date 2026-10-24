import type { DiffFile, Project, Session, Stack, Worktree } from '../shared/types.ts'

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
}

export interface ControlContext {
  workspace: () => Workspace
  /** The app's own HTTP API; rejects with the route's error text. */
  call: (method: string, path: string, body?: unknown) => Promise<any>
  /** The session asking, when it is one of the app's own. */
  sessionID: string | null
}

type Arguments = Record<string, unknown>

export interface ControlOperation {
  name: string
  /** Only looks: free in every access mode. Everything else is asked about first unless the session has full access. */
  readOnly?: true
  /** Changes only the project map, never code or sessions: free in every access mode too. */
  mapOnly?: true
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
  if (!matches.length) throw new Error(`No ${kind} matches "${reference}". list_workspace shows what there is.`)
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
    sessions: workspace.sessions.filter((session) => session.worktreeID === worktree.id).map((session) => ({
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
    description: 'Claude Code conversations on this Mac, from any app or terminal, newest first: id, name, first message and folder. query narrows by name, id or first message.',
    inputSchema: { type: 'object', properties: { query: text('Part of a name, an id or a first message.') } },
    run: async (args, context) => {
      const query = given(args.query)
      return context.call('GET', `/api/claude-sessions${query ? `?q=${encodeURIComponent(query)}` : ''}`)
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
    description: 'The app\'s settings: the map and visual answers switches, the defaults new sessions take, and where worktrees go.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, context) => context.call('GET', '/api/settings'),
  },
  {
    name: 'update_settings',
    description: 'Turns the map (mapMode) or visual answers (visualAnswers) on or off for the whole app. Changing visual answers restarts each Claude session\'s process at its next message.',
    inputSchema: { type: 'object', properties: { mapMode: flag('The map in place of the sidebar.'), visualAnswers: flag('Tables, diagrams and presentations instead of prose.') } },
    run: async (args, context) => {
      const patch: Arguments = {}
      for (const key of ['mapMode', 'visualAnswers']) if (typeof args[key] === 'boolean') patch[key] = args[key]
      if (!Object.keys(patch).length) throw new Error('Give mapMode or visualAnswers as true or false.')
      const settings = await context.call('PUT', '/api/settings', patch)
      return { mapMode: !!settings.mapMode, visualAnswers: !!settings.visualAnswers }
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
