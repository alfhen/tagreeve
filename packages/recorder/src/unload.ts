export const UNLOAD_BINDING = '__tagreeveUnloadSend';
export const UNLOAD_FLUSH = '__tagreeveFlushUnload';

export interface UnloadSendPayload {
  key: string;
  method: string;
  url: string;
  resourceType: 'ping' | 'fetch';
  postData: string | null;
  headers?: Record<string, string>;
  frameUrl: string;
  queuedAt: number;
}

/**
 * The page-side answers of a read-only run, added to the fetch wrapper above them. A write XHR while the page hides is queued
 * like a keepalive send and completes locally with a 204, so a page that stays alive sees an answer and nothing is sent.
 * fetchLater sends when the page goes away or after its delay, with no hook to stop it: a write is queued as stubbed instead.
 */
const readOnlyPart = `
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  const nativeAbort = XMLHttpRequest.prototype.abort;
  // A local answer belongs to one send: open and abort drop it and invalidate its queued events.
  const reset = (xhr) => {
    xhr.__tagreeveToken = null;
    for (const name of xhr.__tagreeveInstalled || []) delete xhr[name];
    xhr.__tagreeveInstalled = [];
  };
  XMLHttpRequest.prototype.abort = function () {
    reset(this);
    return nativeAbort.apply(this, arguments);
  };
  XMLHttpRequest.prototype.open = function (method, url) {
    reset(this);
    this.__tagreeveWrite = isWrite(method) ? { method: String(method).toUpperCase(), url } : null;
    return nativeOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const write = this.__tagreeveWrite;
    if (!write || !isLeaving()) return nativeSend.apply(this, arguments);
    enqueue(write.method, write.url, 'fetch', body, null);
    const xhr = this;
    const token = (xhr.__tagreeveToken = {});
    const answer = { readyState: 4, status: 204, statusText: 'No Content', responseText: '', response: '', responseURL: new URL(String(write.url), location.href).href };
    // Each step re-checks the token: a listener that reopens or aborts the object during an event ends the old send's events.
    const live = () => xhr.__tagreeveToken === token;
    setTimeout(() => {
      if (!live()) return;
      // A property the page defined on this object stays its own, and reset leaves it alone.
      xhr.__tagreeveInstalled = Object.keys(answer).filter((name) => !Object.prototype.hasOwnProperty.call(xhr, name));
      for (const name of xhr.__tagreeveInstalled) Object.defineProperty(xhr, name, { configurable: true, get: () => answer[name] });
      xhr.dispatchEvent(new Event('readystatechange'));
      if (live()) xhr.dispatchEvent(new ProgressEvent('load'));
      if (live()) xhr.dispatchEvent(new ProgressEvent('loadend'));
    }, 0);
    return undefined;
  };
  if (typeof window.fetchLater === 'function') {
    const nativeLater = window.fetchLater;
    window.fetchLater = function (input, init) {
      const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
      if (!isWrite(method)) return nativeLater.apply(this, arguments);
      const url = input instanceof Request ? input.url : input;
      const body = init && init.body != null ? init.body : null;
      enqueue(String(method).toUpperCase(), url, 'fetch', body, null);
      return { activated: false };
    };
  }
`;

/**
 * Stub and server mode (not live). Unload-time sends to serverHosts are answered here too, so they set no cookies. Chromium neither routes nor reports requests a page sends from pagehide or
 * visibilitychange, and binding calls made from those handlers are lost. While the page is hidden or
 * unloading, sendBeacon and keepalive fetch are answered in the page. Each one is queued in
 * sessionStorage until the binding call is acknowledged, and the next document in the tab replays the queue.
 * A send is not recorded if the tab never loads another document of the same origin and is not flushed by close().
 * A frame without sessionStorage (a sandboxed one without allow-same-origin) cannot queue, so its sends are lost:
 * swallowed, and not recorded.
 */
export function unloadScript({ readOnly }: { readOnly: boolean }): string {
  return `(() => {
  const binding = ${JSON.stringify(UNLOAD_BINDING)};
  const STORE = '__tagreeveUnloadQueue';
  let leaving = false;
  const readOnly = ${readOnly};
  const isWrite = (method) => !/^(GET|HEAD|OPTIONS)$/i.test(String(method || 'GET'));
  const isLeaving = () => leaving || document.visibilityState === 'hidden';
  addEventListener('pagehide', () => { leaving = true; }, true);
  addEventListener('beforeunload', () => { leaving = true; }, true);
  addEventListener('pageshow', () => { leaving = false; }, true);
  const load = () => {
    try { return JSON.parse(sessionStorage.getItem(STORE) || '[]'); } catch { return []; }
  };
  const save = (queue) => {
    try { sessionStorage.setItem(STORE, JSON.stringify(queue)); } catch {}
  };
  const deliver = (entry) => {
    const send = window[binding];
    if (typeof send !== 'function') return;
    send(entry).then(() => save(load().filter((e) => e.key !== entry.key)), () => {});
  };
  window.${UNLOAD_FLUSH} = () => { for (const entry of load()) deliver(entry); };
  const serialise = (body) => {
    if (typeof body === 'string') return { postData: body, headers: {} };
    if (body == null) return { postData: null, headers: {} };
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const boundary = '----tagreeve' + Math.random().toString(36).slice(2);
      let text = '';
      for (const [name, value] of body) {
        const file = typeof value === 'string' ? null : value;
        text += '--' + boundary + '\\r\\nContent-Disposition: form-data; name="' + name + '"' +
          (file ? '; filename="' + file.name + '"\\r\\nContent-Type: ' + (file.type || 'application/octet-stream') : '') +
          '\\r\\n\\r\\n' + (file ? '[file]' : value) + '\\r\\n';
      }
      return { postData: text + '--' + boundary + '--\\r\\n', headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } };
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return { postData: body.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' } };
    }
    return { postData: '[non-text body]', headers: {} };
  };
  const enqueue = (method, url, resourceType, body, contentType) => {
    const { postData, headers } = serialise(body);
    if (contentType && !(typeof FormData !== 'undefined' && body instanceof FormData)) headers['content-type'] = contentType;
    const entry = {
      key: Math.random().toString(36).slice(2) + Date.now().toString(36),
      method,
      url: new URL(String(url), location.href).href,
      resourceType,
      postData,
      headers,
      frameUrl: location.href,
      queuedAt: Date.now(),
    };
    save([...load(), entry]);
    deliver(entry);
  };
  const beacon = navigator.sendBeacon;
  navigator.sendBeacon = function (url, data) {
    if (!isLeaving()) return beacon.call(this, url, data);
    enqueue('POST', url, 'ping', data, null);
    return true;
  };
  // A Request body is a stream that cannot be read synchronously while the page unloads, so the constructor keeps the source body.
  const requestBodies = new WeakMap();
  const NativeRequest = window.Request;
  window.Request = new Proxy(NativeRequest, {
    construct(target, args, newTarget) {
      const request = Reflect.construct(target, args, newTarget);
      const init = args[1];
      const body = init && init.body != null ? init.body : args[0] instanceof NativeRequest ? requestBodies.get(args[0]) : undefined;
      if (body !== undefined) requestBodies.set(request, body);
      return request;
    },
  });
  const nativeClone = NativeRequest.prototype.clone;
  NativeRequest.prototype.clone = function () {
    const copy = nativeClone.call(this);
    if (requestBodies.has(this)) requestBodies.set(copy, requestBodies.get(this));
    return copy;
  };
  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    const keepalive = (init && init.keepalive) || (input instanceof Request && input.keepalive);
    const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
    if (!isLeaving() || !(keepalive || (readOnly && isWrite(method)))) return nativeFetch.apply(this, arguments);
    const url = input instanceof Request ? input.url : input;
    let contentType = null;
    try { contentType = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined)).get('content-type'); } catch {}
    const body = init && init.body != null ? init.body : input instanceof Request ? requestBodies.get(input) ?? (input.body ? input.body : null) : null;
    enqueue(method.toUpperCase(), url, 'fetch', body, contentType);
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  ${readOnly ? readOnlyPart : ''}
  window.${UNLOAD_FLUSH}();
})();`;
}
