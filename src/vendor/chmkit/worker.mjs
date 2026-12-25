import {
  init_browser_buffer
} from "./chunks/chunk-KMNLRCGW.mjs";

// src/worker/index.ts
init_browser_buffer();

// src/worker/client.ts
init_browser_buffer();

// src/worker/protocol.ts
init_browser_buffer();
var RPC_PROTOCOL = "chmkit.rpc.v1";
var RpcError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "RpcError";
  }
};
var RemoteArchiveError = class extends RpcError {
  constructor(error) {
    super(error.code, error.message);
    this.name = error.name;
  }
};
function serializeError(error) {
  const fallback = {
    name: "Error",
    message: "Archive operation failed",
    code: "ARCHIVE_ERROR"
  };
  try {
    if (!(error instanceof Error)) return fallback;
    return {
      name: typeof error.name === "string" && error.name ? error.name.slice(0, 100) : "Error",
      message: typeof error.message === "string" ? error.message.slice(0, 2048) : fallback.message,
      code: error instanceof RpcError && typeof error.code === "string" && error.code ? error.code.slice(0, 100) : fallback.code
    };
  } catch {
    return fallback;
  }
}
function failure(id, error) {
  return {
    protocol: RPC_PROTOCOL,
    kind: "response",
    id,
    ok: false,
    error: serializeError(error)
  };
}
var DEFAULT_RPC_LIMITS = Object.freeze({
  maxInputBytes: 128 * 1024 * 1024,
  maxOutputBytes: 64 * 1024 * 1024,
  maxStringLength: 8192,
  maxPending: 128,
  maxArchives: 8,
  maxCollectionEntries: 1e5
});
function resolveLimits(limits = {}) {
  const result = { ...DEFAULT_RPC_LIMITS, ...limits };
  for (const value of Object.values(result)) {
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new RpcError(
        "INVALID_REQUEST",
        "RPC limits must be positive safe integers"
      );
  }
  return result;
}
function invalid(message) {
  throw new RpcError("INVALID_REQUEST", message);
}
function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("Expected an object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    invalid("Expected a plain object");
  return value;
}
function keys(value, allowed) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    invalid("Unexpected message field");
}
function text(value, limits, label = "string") {
  if (typeof value !== "string" || value.length === 0)
    invalid(`Invalid ${label}`);
  if (value.length > limits.maxStringLength)
    throw new RpcError("LIMIT_EXCEEDED", `${label} is too long`);
  return value;
}
function integer(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid("Expected a non-negative safe integer");
}
function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9:_-]{1,100}$/.test(value);
}
function readerOptions(value, limits) {
  const options = record(value);
  keys(options, [
    "maxCacheBytes",
    "maxFileSize",
    "cacheStrategy",
    "defaultEncoding",
    "readAhead",
    "adaptivePreload"
  ]);
  for (const field of ["maxCacheBytes", "maxFileSize"]) {
    if (options[field] !== void 0) integer(options[field]);
  }
  if (options.cacheStrategy !== void 0 && options.cacheStrategy !== "none" && options.cacheStrategy !== "lru")
    invalid("Invalid cache strategy");
  if (options.defaultEncoding !== void 0)
    text(options.defaultEncoding, limits, "encoding");
  if (options.readAhead !== void 0 && typeof options.readAhead !== "boolean")
    invalid("readAhead must be a boolean");
  if (options.adaptivePreload !== void 0) {
    const config = record(options.adaptivePreload);
    keys(config, ["maxFiles", "maxBytes"]);
    integer(config.maxFiles);
    integer(config.maxBytes);
    if (config.maxFiles < 1 || config.maxFiles > 32 || config.maxBytes < 1)
      invalid(
        "adaptivePreload requires maxFiles in [1, 32] and positive maxBytes"
      );
  }
}
function validateWorkerOpen(value, limits) {
  const params = record(value);
  keys(params, ["source", "options"]);
  if (!(params.source instanceof Uint8Array) || !(params.source.buffer instanceof ArrayBuffer))
    invalid("Open expects bytes backed by an ArrayBuffer");
  if (params.source.byteLength > limits.maxInputBytes)
    throw new RpcError("LIMIT_EXCEEDED", "Archive input exceeds limit");
  if (params.options !== void 0) readerOptions(params.options, limits);
  return params;
}
function searchOptions(value, limits) {
  const options = record(value);
  keys(options, [
    "caseSensitive",
    "wholeWord",
    "maxResults",
    "maxMatchesPerFile",
    "pattern",
    "encoding",
    "contextLength"
  ]);
  for (const field of ["caseSensitive", "wholeWord"]) {
    if (options[field] !== void 0 && typeof options[field] !== "boolean")
      invalid("Expected a boolean");
  }
  for (const field of ["maxResults", "maxMatchesPerFile", "contextLength"]) {
    if (options[field] !== void 0) {
      integer(options[field]);
      if (options[field] > limits.maxCollectionEntries)
        throw new RpcError("LIMIT_EXCEEDED", "Search option exceeds limit");
    }
  }
  for (const field of ["pattern", "encoding"]) {
    if (options[field] !== void 0) text(options[field], limits, field);
  }
}
function validateRequest(value, limits, validateOpen) {
  const message = record(value);
  if (message.protocol !== RPC_PROTOCOL || !validId(message.id))
    invalid("Invalid protocol or request id");
  if (message.kind === "cancel") {
    keys(message, ["protocol", "kind", "id"]);
    return message;
  }
  keys(message, [
    "protocol",
    "kind",
    "id",
    "method",
    "params",
    "transferResult"
  ]);
  if (message.kind !== "request") invalid("Invalid message kind");
  if (message.transferResult !== void 0 && typeof message.transferResult !== "boolean")
    invalid("Invalid transfer flag");
  const params = record(message.params);
  switch (message.method) {
    case "open":
      validateOpen(params, limits);
      break;
    case "read":
      keys(params, ["archiveId", "path", "start", "end"]);
      text(params.path, limits, "archive path");
      if (params.start !== void 0) integer(params.start);
      if (params.end !== void 0) integer(params.end);
      if (params.start !== void 0 && params.end !== void 0 && params.start > params.end)
        invalid("Invalid byte range");
      break;
    case "list":
      keys(params, ["archiveId", "pattern"]);
      if (params.pattern !== void 0) text(params.pattern, limits, "pattern");
      break;
    case "search":
      keys(params, ["archiveId", "keyword", "options"]);
      text(params.keyword, limits, "keyword");
      if (params.options !== void 0) searchOptions(params.options, limits);
      break;
    case "toc":
    case "close":
      keys(params, ["archiveId"]);
      break;
    case "dispose":
      keys(params, []);
      break;
    default:
      invalid("Unknown RPC method");
  }
  if (message.method !== "open" && message.method !== "dispose" && !validId(params.archiveId))
    invalid("Invalid archive id");
  return message;
}
function checkOutput(value, limits) {
  let bytes = 0;
  let entries = 0;
  const ancestors = /* @__PURE__ */ new Set();
  const visit = (item, depth) => {
    if (++entries > limits.maxCollectionEntries || depth > 64)
      throw new RpcError(
        "LIMIT_EXCEEDED",
        "Result has too many entries or levels"
      );
    if (typeof item === "string") bytes += item.length * 2;
    else if (item instanceof Uint8Array && item.buffer instanceof ArrayBuffer)
      bytes += item.byteLength;
    else if (item === null) return;
    else if (typeof item === "boolean" || typeof item === "number" && Number.isFinite(item))
      bytes += 8;
    else if (typeof item === "object" && item !== null) {
      if (ancestors.has(item)) invalid("Cyclic result");
      ancestors.add(item);
      if (!Array.isArray(item)) record(item);
      else if (item.length > limits.maxCollectionEntries)
        throw new RpcError(
          "LIMIT_EXCEEDED",
          "Result array exceeds entry limit"
        );
      for (const key in item) {
        if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
        if (++entries > limits.maxCollectionEntries)
          throw new RpcError("LIMIT_EXCEEDED", "Result has too many entries");
        const child = item[key];
        bytes += key.length * 2;
        if (child !== void 0) visit(child, depth + 1);
        if (bytes > limits.maxOutputBytes) break;
      }
      ancestors.delete(item);
    } else invalid("Non-serializable result");
    if (bytes > limits.maxOutputBytes)
      throw new RpcError("LIMIT_EXCEEDED", "Result exceeds output limit");
  };
  visit(value, 0);
}
function validateResponse(value, limits) {
  const message = record(value);
  if (message.protocol !== RPC_PROTOCOL || message.kind !== "response" || !validId(message.id))
    invalid("Invalid response envelope");
  if (message.ok === true) {
    keys(message, ["protocol", "kind", "id", "ok", "result"]);
    checkOutput(message.result, limits);
  } else if (message.ok === false) {
    keys(message, ["protocol", "kind", "id", "ok", "error"]);
    validateSerializedError(message.error);
  } else invalid("Invalid response status");
  return message;
}
function validateSerializedError(value) {
  const error = record(value);
  keys(error, ["name", "message", "code"]);
  if (typeof error.message !== "string" || error.message.length > 2048)
    invalid("Invalid remote error");
  for (const field of ["name", "code"]) {
    if (typeof error[field] !== "string" || !error[field] || error[field].length > 100)
      invalid("Invalid remote error");
  }
}
function validateFatal(value) {
  const message = record(value);
  if (message.kind !== "fatal") return void 0;
  keys(message, ["protocol", "kind", "error"]);
  if (message.protocol !== RPC_PROTOCOL)
    invalid("Invalid fatal message protocol");
  validateSerializedError(message.error);
  return message;
}
function validateResult(method, result) {
  if (method === "read") {
    if (!(result instanceof Uint8Array) || !(result.buffer instanceof ArrayBuffer))
      invalid("Expected binary response");
  } else if (method === "open") {
    const opened = record(result);
    keys(opened, ["archiveId"]);
    if (!validId(opened.archiveId)) invalid("Invalid archive response");
  } else if (method === "close" || method === "dispose") {
    if (result !== null) invalid("Expected empty response");
  } else if (!Array.isArray(result)) invalid("Expected array response");
  else if (method === "list") {
    if (result.some((item) => typeof item !== "string"))
      invalid("Expected file paths");
  } else if (method === "toc") {
    const visit = (items) => {
      for (const value of items) {
        const item = record(value);
        keys(item, ["name", "local", "level", "children"]);
        if (typeof item.name !== "string" || typeof item.local !== "string")
          invalid("Invalid navigation entry");
        integer(item.level);
        if (item.children !== void 0) {
          if (!Array.isArray(item.children))
            invalid("Invalid navigation children");
          visit(item.children);
        }
      }
    };
    visit(result);
  } else if (method === "search") {
    for (const value of result) {
      const item = record(value);
      keys(item, ["path", "fileName", "matches", "score"]);
      if (typeof item.path !== "string" || typeof item.fileName !== "string" || !Array.isArray(item.matches))
        invalid("Invalid search result");
      if (item.score !== void 0 && (typeof item.score !== "number" || !Number.isFinite(item.score)))
        invalid("Invalid search score");
      for (const value2 of item.matches) {
        const match = record(value2);
        keys(match, ["index", "length", "match", "line", "column", "context"]);
        for (const field of ["index", "length", "line", "column"])
          integer(match[field]);
        if (typeof match.match !== "string" || typeof match.context !== "string")
          invalid("Invalid search match");
      }
    }
  }
}

// src/worker/client.ts
var RpcClient = class {
  constructor(transport, validateOpen, options = {}) {
    this.transport = transport;
    this.validateOpen = validateOpen;
    this.options = options;
    this.pending = /* @__PURE__ */ new Map();
    this.sequence = 0;
    this.namespace = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    this.stopped = false;
    this.remoteDisposed = false;
    this.limits = resolveLimits(options.limits);
    this.timeoutMs = options.timeoutMs ?? 3e4;
    this.checkTimeout(this.timeoutMs);
    this.unsubscribe = transport.subscribe(
      (data) => this.receive(data),
      () => this.stop(new RpcError("TRANSPORT_ERROR", "Archive transport failed"))
    );
  }
  request(method, params, options = {}, transfer = []) {
    try {
      if (this.stopped || this.disposing && method !== "dispose")
        throw new RpcError("DISPOSED", "Archive client is disposed");
      if (options.signal?.aborted)
        throw new RpcError("ABORTED", "Request cancelled");
      const timeout = options.timeoutMs ?? this.timeoutMs;
      this.checkTimeout(timeout);
      if (this.pending.size >= this.limits.maxPending && method !== "dispose")
        throw new RpcError("LIMIT_EXCEEDED", "Too many pending requests");
      const id = `${this.namespace}:${++this.sequence}`;
      const message = {
        protocol: RPC_PROTOCOL,
        kind: "request",
        id,
        method,
        params,
        transferResult: options.transferResult ?? false
      };
      validateRequest(message, this.limits, this.validateOpen);
      return new Promise((resolve, reject) => {
        let timer;
        const cancel = (code, reason) => {
          const pending = this.pending.get(id);
          if (!pending) return;
          this.pending.delete(id);
          pending.cleanup();
          pending.reject(new RpcError(code, reason));
          try {
            this.transport.send({ protocol: RPC_PROTOCOL, kind: "cancel", id });
          } catch {
            this.stop(
              new RpcError("TRANSPORT_ERROR", "Archive transport failed")
            );
          }
        };
        const abort = () => cancel("ABORTED", "Request cancelled");
        const cleanup = () => {
          if (timer !== void 0) clearTimeout(timer);
          options.signal?.removeEventListener("abort", abort);
        };
        this.pending.set(id, {
          method,
          resolve: (value) => resolve(value),
          reject,
          cleanup
        });
        options.signal?.addEventListener("abort", abort);
        if (options.signal?.aborted) {
          abort();
          return;
        }
        if (timeout > 0)
          timer = setTimeout(
            () => cancel("TIMEOUT", "Archive request timed out"),
            timeout
          );
        try {
          this.transport.send(message, transfer);
        } catch {
          this.stop(
            new RpcError("TRANSPORT_ERROR", "Unable to send archive request")
          );
        }
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }
  checkTimeout(timeout) {
    if (!Number.isSafeInteger(timeout) || timeout < 0 || timeout > 2147483647)
      throw new RpcError(
        "INVALID_REQUEST",
        "Timeout must be an integer between 0 and 2147483647"
      );
  }
  receive(raw) {
    if (this.stopped) return;
    try {
      const fatal = validateFatal(raw);
      if (fatal) {
        this.stop(new RemoteArchiveError(fatal.error));
        return;
      }
      const response = validateResponse(raw, this.limits);
      const pending = this.pending.get(response.id);
      if (!pending) return;
      if (response.ok) validateResult(pending.method, response.result);
      this.pending.delete(response.id);
      pending.cleanup();
      if (response.ok) pending.resolve(response.result);
      else pending.reject(new RemoteArchiveError(response.error));
    } catch {
      this.stop(
        new RpcError("INVALID_RESPONSE", "Invalid archive transport response")
      );
    }
  }
  stop(error) {
    if (this.stopped) return;
    this.stopped = true;
    for (const [id, pending] of this.pending) {
      try {
        this.transport.send({ protocol: RPC_PROTOCOL, kind: "cancel", id });
      } catch {
      }
      pending.cleanup();
      pending.reject(error);
    }
    this.pending.clear();
    if (!this.remoteDisposed) {
      try {
        this.transport.send({
          protocol: RPC_PROTOCOL,
          kind: "request",
          id: `${this.namespace}:cleanup`,
          method: "dispose",
          params: {}
        });
      } catch {
      }
    }
    this.unsubscribe?.();
    if (this.options.terminateOnDispose) this.transport.terminate?.();
  }
  dispose(options) {
    if (this.disposing) return this.disposing;
    if (this.stopped) return Promise.resolve();
    const request = this.request("dispose", {}, options);
    this.disposing = request.then(() => {
      this.remoteDisposed = true;
    }).finally(() => {
      this.stop(new RpcError("DISPOSED", "Archive client is disposed"));
    });
    for (const [id, pending] of this.pending) {
      if (pending.method === "dispose") continue;
      this.pending.delete(id);
      pending.cleanup();
      pending.reject(new RpcError("DISPOSED", "Archive client is disposing"));
      try {
        this.transport.send({ protocol: RPC_PROTOCOL, kind: "cancel", id });
      } catch {
      }
    }
    return this.disposing;
  }
};
var RemoteArchive = class {
  /** @internal */
  constructor(client, archiveId) {
    this.client = client;
    this.archiveId = archiveId;
    this.closed = false;
  }
  assertOpen() {
    if (this.closed || this.closing)
      throw new RpcError("CLOSED", "Archive handle is closing or closed");
  }
  async read(path, options) {
    this.assertOpen();
    return this.client.request(
      "read",
      { archiveId: this.archiveId, path },
      options
    );
  }
  async readRange(path, start = 0, end, options) {
    this.assertOpen();
    return this.client.request(
      "read",
      { archiveId: this.archiveId, path, start, end },
      options
    );
  }
  async list(pattern, options) {
    this.assertOpen();
    return this.client.request(
      "list",
      { archiveId: this.archiveId, pattern },
      options
    );
  }
  async toc(options) {
    this.assertOpen();
    return this.client.request("toc", { archiveId: this.archiveId }, options);
  }
  async search(keyword, searchOptions2, options) {
    this.assertOpen();
    return this.client.request(
      "search",
      { archiveId: this.archiveId, keyword, options: searchOptions2 },
      options
    );
  }
  close(options) {
    if (this.closing) return this.closing;
    this.closing = this.client.request("close", { archiveId: this.archiveId }, options).then(
      () => {
        this.closed = true;
      },
      (error) => {
        if (error instanceof RemoteArchiveError && (error.code === "NOT_FOUND" || error.code === "CLOSED")) {
          this.closed = true;
          return;
        }
        this.closing = void 0;
        throw error;
      }
    );
    return this.closing;
  }
};
function endpointTransport(endpoint) {
  return {
    send: (message, transfer) => endpoint.postMessage(message, transfer ?? []),
    subscribe(message, failure2) {
      const receive = (event) => message(event.data);
      endpoint.addEventListener("message", receive);
      endpoint.addEventListener("error", failure2);
      endpoint.addEventListener("messageerror", failure2);
      return () => {
        endpoint.removeEventListener("message", receive);
        endpoint.removeEventListener("error", failure2);
        endpoint.removeEventListener("messageerror", failure2);
      };
    },
    terminate: () => endpoint.terminate?.()
  };
}
function createWorkerClient(endpoint, options) {
  return new WorkerArchiveClient(endpoint, options);
}
var WorkerArchiveClient = class {
  constructor(endpoint, options) {
    this.limits = resolveLimits(options?.limits);
    this.client = new RpcClient(
      endpointTransport(endpoint),
      validateWorkerOpen,
      options
    );
  }
  async open(source, options = {}) {
    const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
    if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer))
      throw new RpcError(
        "INVALID_REQUEST",
        "Open expects Uint8Array or ArrayBuffer"
      );
    validateWorkerOpen(
      { source: bytes, options: options.readerOptions },
      this.limits
    );
    if (options.transferInput && bytes.buffer.byteLength > this.limits.maxInputBytes)
      throw new RpcError(
        "LIMIT_EXCEEDED",
        "Transferred backing buffer exceeds input limit"
      );
    const owned = options.transferInput ? bytes : Uint8Array.from(bytes);
    const result = await this.client.request(
      "open",
      { source: owned, options: options.readerOptions },
      options,
      options.transferInput ? [owned.buffer] : []
    );
    return new RemoteArchive(this.client, result.archiveId);
  }
  dispose(options) {
    return this.client.dispose(options);
  }
};

// src/worker/host.ts
init_browser_buffer();

// src/worker/session.ts
init_browser_buffer();
var ArchiveSession = class {
  constructor(options) {
    this.options = options;
    this.archives = /* @__PURE__ */ new Map();
    this.tasks = /* @__PURE__ */ new Map();
    this.opening = 0;
    this.openingJobs = /* @__PURE__ */ new Set();
    this.openRequests = /* @__PURE__ */ new Map();
    this.sequence = 0;
    this.disposed = false;
    this.limits = resolveLimits(options.limits);
  }
  async handle(raw) {
    let request;
    try {
      const message = validateRequest(
        raw,
        this.limits,
        this.options.validateOpen
      );
      if (message.kind === "cancel") {
        const task2 = this.tasks.get(message.id);
        if (task2) task2.cancelled = true;
        const archiveId = this.openRequests.get(message.id);
        if (archiveId) await this.closeArchive(archiveId);
        return;
      }
      request = message;
    } catch (error) {
      try {
        const id = record(raw).id;
        if (validId(id)) return failure(id, error);
      } catch {
      }
      return;
    }
    if (this.disposed && request.method !== "dispose")
      return failure(
        request.id,
        new RpcError("DISPOSED", "Archive session is disposed")
      );
    if (this.tasks.has(request.id))
      return failure(
        request.id,
        new RpcError("INVALID_REQUEST", "Duplicate active request id")
      );
    if (this.tasks.size >= this.limits.maxPending && request.method !== "dispose")
      return failure(
        request.id,
        new RpcError("LIMIT_EXCEEDED", "Too many active requests")
      );
    const task = { cancelled: false };
    this.tasks.set(request.id, task);
    try {
      const result = await this.execute(request, task);
      if (task.cancelled) return;
      checkOutput(result, this.limits);
      validateResult(request.method, result);
      return {
        protocol: RPC_PROTOCOL,
        kind: "response",
        id: request.id,
        ok: true,
        result
      };
    } catch (error) {
      if (request.method === "open") {
        const archiveId = this.openRequests.get(request.id);
        if (archiveId) {
          try {
            await this.closeArchive(archiveId);
          } catch {
          }
        }
      }
      if (task.cancelled) return;
      const safe = this.options.exposeArchiveErrors === false && !(error instanceof RpcError) ? new RpcError("ARCHIVE_ERROR", "Archive operation failed") : error;
      return failure(request.id, safe);
    } finally {
      this.tasks.delete(request.id);
    }
  }
  async execute(request, task) {
    if (request.method === "dispose") {
      await this.dispose();
      return null;
    }
    if (request.method === "open") {
      if (this.archives.size + this.opening >= this.limits.maxArchives)
        throw new RpcError("LIMIT_EXCEEDED", "Too many open archives");
      this.opening++;
      const job = (async () => {
        const archive = await this.options.open(request.params, {
          isCancelled: () => task.cancelled || this.disposed
        });
        if (task.cancelled || this.disposed) {
          await archive.close();
          throw new RpcError("ABORTED", "Open was cancelled");
        }
        const archiveId = `archive:${++this.sequence}`;
        this.archives.set(archiveId, {
          archive,
          tail: Promise.resolve(),
          closing: false
        });
        this.openRequests.set(request.id, archiveId);
        return { archiveId };
      })();
      this.openingJobs.add(job);
      try {
        return await job;
      } finally {
        this.opening--;
        this.openingJobs.delete(job);
      }
    }
    const slot = this.archives.get(request.params.archiveId);
    if (!slot)
      throw new RpcError(
        "NOT_FOUND",
        "Archive capability does not exist in this session"
      );
    if (slot.closing) throw new RpcError("CLOSED", "Archive is closing");
    if (request.method === "close") slot.closing = true;
    const operation = slot.tail.then(async () => {
      if (task.cancelled && request.method !== "close")
        throw new RpcError("ABORTED", "Request cancelled");
      switch (request.method) {
        case "read": {
          const { path, start, end } = request.params;
          const bytes = start !== void 0 || end !== void 0 ? await slot.archive.readRange(path, start ?? 0, end) : await slot.archive.readFile(path);
          if (!(bytes instanceof Uint8Array))
            throw new RpcError(
              "INVALID_RESULT",
              "Archive returned non-binary data"
            );
          if (bytes.byteLength > this.limits.maxOutputBytes)
            throw new RpcError("LIMIT_EXCEEDED", "Read exceeds output limit");
          return Uint8Array.from(bytes);
        }
        case "list":
          return slot.archive.listFiles(request.params.pattern);
        case "toc":
          return slot.archive.getTOC();
        case "search":
          return slot.archive.search(
            request.params.keyword,
            request.params.options
          );
        case "close":
          try {
            await slot.archive.close();
          } finally {
            this.forgetArchive(request.params.archiveId);
          }
          return null;
      }
    });
    slot.tail = operation.catch(() => void 0);
    return operation;
  }
  hasArchive(archiveId) {
    return this.archives.has(archiveId);
  }
  forgetArchive(archiveId) {
    this.archives.delete(archiveId);
    for (const [id, opened] of this.openRequests) {
      if (opened === archiveId) this.openRequests.delete(id);
    }
  }
  async closeArchive(archiveId) {
    const slot = this.archives.get(archiveId);
    if (!slot) return;
    if (slot.closing) {
      await slot.tail;
      return;
    }
    slot.closing = true;
    const close = slot.tail.then(() => slot.archive.close()).finally(() => this.forgetArchive(archiveId));
    slot.tail = close.catch(() => void 0);
    await close;
  }
  /** Invalidates immediately, drains in-flight archive calls, and closes every handle. */
  dispose() {
    if (this.disposal) return this.disposal;
    this.disposed = true;
    const closing = [...this.archives.keys()].map((id) => this.closeArchive(id));
    this.disposal = (async () => {
      const results = await Promise.allSettled([
        ...closing,
        ...this.openingJobs
      ]);
      this.archives.clear();
      this.openRequests.clear();
      const failed = results.find(
        (result) => result.status === "rejected" && !(result.reason instanceof RpcError && result.reason.code === "ABORTED")
      );
      if (failed?.status === "rejected") throw failed.reason;
    })();
    return this.disposal;
  }
};

// src/worker/host.ts
function createWorkerArchiveHost(endpoint, factory, options = {}) {
  const session = new ArchiveSession({
    open: (params, context) => factory(params.source, params.options, context),
    validateOpen: validateWorkerOpen,
    limits: options.limits
  });
  let stopped = false;
  let disposal;
  const detach = () => {
    stopped = true;
    endpoint.removeEventListener("message", receive);
    endpoint.removeEventListener("messageerror", broken);
  };
  const notifyFatal = (code, message) => {
    try {
      endpoint.postMessage(
        {
          protocol: RPC_PROTOCOL,
          kind: "fatal",
          error: serializeError(new RpcError(code, message))
        },
        []
      );
    } catch {
    }
  };
  const dispose = () => {
    if (!disposal) {
      if (!stopped) notifyFatal("DISPOSED", "Archive host is disposed");
      detach();
      disposal = session.dispose();
    }
    return disposal;
  };
  const broken = () => {
    notifyFatal("TRANSPORT_ERROR", "Unable to deserialize archive request");
    detach();
    void dispose().catch((error) => options.onError?.(error));
  };
  const receive = (event) => {
    if (stopped) return;
    void (async () => {
      const response = await session.handle(event.data);
      if (!response || stopped) return;
      try {
        const transfer = response.ok && response.result instanceof Uint8Array && event.data.transferResult === true ? [response.result.buffer] : [];
        endpoint.postMessage(response, transfer);
      } catch (error) {
        try {
          endpoint.postMessage(failure(response.id, error), []);
        } catch {
          await dispose();
          options.onError?.(error);
        }
      }
      if (event.data.method === "dispose" && response.ok)
        detach();
    })().catch((error) => options.onError?.(error));
  };
  endpoint.addEventListener("message", receive);
  endpoint.addEventListener("messageerror", broken);
  return { dispose };
}
export {
  DEFAULT_RPC_LIMITS,
  RPC_PROTOCOL,
  RemoteArchive,
  RemoteArchiveError,
  RpcError,
  WorkerArchiveClient,
  createWorkerArchiveHost,
  createWorkerClient,
  createWorkerArchiveHost as serveWorker
};
//# sourceMappingURL=worker.mjs.map
