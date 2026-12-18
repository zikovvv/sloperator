import { cpus, loadavg } from 'node:os'

/** How many workers the test runs use: E2E_WORKERS and UNIT_WORKERS when set, else by how loaded the machine is. */
export function workers() {
  const load = loadavg()[0], cores = cpus().length
  const auto = load < cores ? { e2e: 3, unit: 4 } : load < 20 ? { e2e: 2, unit: 2 } : { e2e: 1, unit: 1 }
  const given = (name: string, fallback: number) => { const count = Number(process.env[name]); return Number.isInteger(count) && count > 0 ? count : fallback }
  return { e2e: given('E2E_WORKERS', auto.e2e), unit: given('UNIT_WORKERS', auto.unit), load, cores }
}
