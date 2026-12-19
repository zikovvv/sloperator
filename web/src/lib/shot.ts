/** A picture of part of the page, drawn from the DOM: windows, and the pages inside answer windows. */
export interface Region { left: number; top: number; width: number; height: number }

const MAX_SIDE = 1600
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The page's own CSS, for the picture: rules it cannot read (another origin) are left out. */
function pageStyles(): string {
  return [...document.styleSheets].map((sheet) => { try { return [...sheet.cssRules].map((rule) => rule.cssText).join('\n') } catch { return '' } }).join('\n')
}

/** Each iframe's page in its place, as a box with its own styles: an SVG picture draws no frames. */
function inlineFrames(from: Element, into: Element) {
  const frames = [...from.querySelectorAll('iframe')]
  const copies = [...into.querySelectorAll('iframe')]
  frames.forEach((frame, at) => {
    // A sandboxed frame keeps its document to itself: its source is read instead.
    const page = frame.contentDocument ?? (frame.srcdoc ? new DOMParser().parseFromString(frame.srcdoc, 'text/html') : null)
    const box = document.createElement('div')
    box.setAttribute('style', `width:${frame.clientWidth}px;height:${frame.clientHeight}px;overflow:hidden;background:${page ? (frame.contentDocument ? getComputedStyle(page.body).backgroundColor : getComputedStyle(document.body).backgroundColor) : 'transparent'}`)
    if (page) {
      const inner = document.createElement('div')
      inner.setAttribute('style', `transform:translateY(${-(page.scrollingElement?.scrollTop ?? 0)}px)`)
      inner.innerHTML = [...page.querySelectorAll('style')].map((style) => style.outerHTML).join('') + [...page.body.children].filter((child) => child.tagName !== 'SCRIPT').map((child) => child.outerHTML).join('')
      box.append(inner)
    }
    copies[at]?.replaceWith(box)
  })
}

/** A PNG (JPEG when large) of the region of the page, as a data URL. */
export async function regionShot(root: HTMLElement, region: Region): Promise<string> {
  const copy = root.cloneNode(true) as HTMLElement
  inlineFrames(root, copy)
  const at = root.getBoundingClientRect()
  copy.style.margin = '0'
  copy.style.width = `${at.width}px`
  copy.style.height = `${at.height}px`
  const scale = Math.min(1, MAX_SIDE / Math.max(region.width, region.height)) * Math.min(2, devicePixelRatio || 1)
  const w = Math.max(1, Math.round(region.width * scale)), h = Math.max(1, Math.round(region.height * scale))
  const html = new XMLSerializer().serializeToString(copy)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${region.left - at.left} ${region.top - at.top} ${region.width} ${region.height}">`
    + `<foreignObject x="0" y="0" width="${at.width}" height="${at.height}"><div xmlns="http://www.w3.org/1999/xhtml" class="${xml(document.documentElement.className)}" style="${xml(document.documentElement.getAttribute('style') ?? '')}"><style>${xml(pageStyles())}</style>${html}</div></foreignObject></svg>`
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const paint = canvas.getContext('2d')!
  paint.fillStyle = getComputedStyle(document.body).backgroundColor
  paint.fillRect(0, 0, w, h)
  paint.drawImage(image, 0, 0, w, h)
  const png = canvas.toDataURL('image/png')
  return png.length < 2_500_000 ? png : canvas.toDataURL('image/jpeg', 0.8)
}
