/** Whether things may move: the browser can animate, and the system does not ask for less of it. */
export const moves = () => typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
