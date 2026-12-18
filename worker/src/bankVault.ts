/** This object has no public route. Its SQLite storage contains only opaque IDs and ciphertext. */
interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<boolean>
  list<T>(): Promise<Map<string, T>>
}

export interface VaultNamespace {
  idFromName(name: string): { toString(): string }
  get(id: { toString(): string }): { fetch(request: Request): Promise<Response> }
}

export const isConnectionId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)

export class BankVault {
  readonly storage: Storage

  constructor(state: { storage: Storage }) {
    this.storage = state.storage
  }

  async fetch(request: Request) {
    const id = new URL(request.url).pathname.slice(1)
    if (!id && request.method === 'GET') {
      return Response.json([...(await this.storage.list<string>()).keys()])
    }
    if (!isConnectionId(id)) return new Response(null, { status: 404 })

    if (request.method === 'GET') {
      const sealed = await this.storage.get<string>(id)
      return new Response(sealed ?? null, { status: sealed ? 200 : 404 })
    }
    if (request.method === 'PUT') {
      await this.storage.put(id, await request.text())
      return new Response(null, { status: 204 })
    }
    if (request.method === 'DELETE') {
      await this.storage.delete(id)
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 405 })
  }
}
