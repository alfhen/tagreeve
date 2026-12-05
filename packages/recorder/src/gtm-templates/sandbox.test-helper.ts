import vm from 'node:vm';
import type { TemplatePermission } from './tpl.ts';

type Fn = (...args: unknown[]) => unknown;

const API_PERMISSION: Record<string, string> = {
  addEventCallback: 'read_event_metadata',
  callInWindow: 'access_globals',
  copyFromDataLayer: 'read_data_layer',
  getContainerVersion: 'read_container_data',
  getClientName: 'read_container_data',
  getRequestHeader: 'read_request',
  getEventData: 'read_event_data',
  sendHttpRequest: 'send_http',
  // Granted only under eventDataAccess 'any'.
  getAllEventData: 'read_event_data',
  // These fall under read_request and are granted by its params.
  getRequestBody: 'read_request',
  getRequestPath: 'read_request',
  getRequestQueryString: 'read_request',
};

// APIs that need no permission in GTM.
const OPEN_APIS = new Set(['makeString', 'JSON']);

export type SandboxHost = {
  data: Record<string, unknown>;
  dataLayer?: Record<string, unknown>;
  containerVersion?: Record<string, unknown>;
  windowFunctions?: Record<string, Fn>;
  // The server request. A header name is lower case.
  headers?: Record<string, string>;
  eventData?: Record<string, unknown>;
  clientName?: string;
  requestPath?: string;
  requestQueryString?: string;
  requestBody?: string;
};

export type SandboxRun = {
  required: string[];
  callbacks: Fn[];
  windowCalls: { name: string; args: unknown[] }[];
  successCalls: number;
  failureCalls: number;
  // How many callbacks were registered each time gtmOnSuccess was called.
  callbacksAtSuccess: number[];
  headerReads: string[];
  requests: { url: string; options: unknown; body: unknown }[];
  fireEvent(containerId: string, eventData: unknown): void;
};

export function runSandbox(
  js: string,
  permissions: TemplatePermission[],
  host: SandboxHost,
): SandboxRun {
  const run: SandboxRun = {
    required: [],
    callbacks: [],
    windowCalls: [],
    successCalls: 0,
    failureCalls: 0,
    callbacksAtSuccess: [],
    headerReads: [],
    requests: [],
    // GTM runs event callbacks only after every tag of the event has called gtmOnSuccess or gtmOnFailure, this tag included.
    fireEvent(containerId, eventData) {
      if (run.successCalls + run.failureCalls === 0) return;
      for (const cb of run.callbacks) cb(containerId, eventData);
    },
  };
  const granted = new Map(permissions.map((p) => [p.id, p]));
  const keysOf = (api: string) => granted.get(API_PERMISSION[api]!)?.keys ?? [];
  const paramsOf = (id: string) => granted.get(id)?.params ?? {};
  const requestGrants = (flag: 'headersAllowed' | 'bodyAllowed' | 'pathAllowed') => {
    const { requestAccess, [flag]: allowed } = paramsOf('read_request');
    return requestAccess === 'any' || (requestAccess === 'specific' && allowed === true);
  };
  const requestApiGrant: Record<string, () => boolean> = {
    getRequestBody: () => requestGrants('bodyAllowed'),
    getRequestPath: () => requestGrants('pathAllowed'),
    getRequestQueryString: () => {
      const { requestAccess, queryParameterAccess } = paramsOf('read_request');
      return requestAccess === 'any' || (requestAccess === 'specific' && queryParameterAccess === 'any');
    },
  };

  const apis: Record<string, Fn> = {
    addEventCallback: (cb) => {
      run.callbacks.push(cb as Fn);
    },
    callInWindow: (name, ...args) => {
      const executable = granted.get('access_globals')?.entries.filter((e) => e.execute) ?? [];
      if (!executable.some((e) => e.key === name)) {
        throw new Error(`callInWindow: no execute permission for ${String(name)}`);
      }
      run.windowCalls.push({ name: name as string, args });
      return host.windowFunctions?.[name as string]?.(...args);
    },
    copyFromDataLayer: (key) => {
      if (!keysOf('copyFromDataLayer').includes(key as string)) {
        throw new Error(`copyFromDataLayer: no permission for ${String(key)}`);
      }
      return host.dataLayer?.[key as string];
    },
    getContainerVersion: () => host.containerVersion ?? {},
    getRequestHeader: (name) => {
      // sGTM grants header reads only under requestAccess 'any', or 'specific' with headersAllowed.
      if (!requestGrants('headersAllowed')) {
        throw new Error('getRequestHeader: read_request does not grant header access');
      }
      if (!keysOf('getRequestHeader').includes(String(name).toLowerCase())) {
        throw new Error(`getRequestHeader: no permission for ${String(name)}`);
      }
      run.headerReads.push(String(name));
      return host.headers?.[String(name).toLowerCase()];
    },
    getEventData: (key) => {
      const anyKey = paramsOf('read_event_data').eventDataAccess === 'any';
      if (!anyKey && !keysOf('getEventData').includes(key as string)) {
        throw new Error(`getEventData: no permission for ${String(key)}`);
      }
      return host.eventData?.[key as string];
    },
    getAllEventData: () => ({ ...host.eventData }),
    getRequestBody: () => host.requestBody,
    getRequestPath: () => host.requestPath,
    getRequestQueryString: () => host.requestQueryString,
    getClientName: () => host.clientName,
    sendHttpRequest: (url, options, body) => {
      const anyUrl = paramsOf('send_http').allowedUrls === 'any';
      if (!anyUrl && !keysOf('sendHttpRequest').includes(url as string)) {
        throw new Error(`sendHttpRequest: no permission for ${String(url)}`);
      }
      run.requests.push({ url: url as string, options, body });
      return undefined;
    },
    JSON: JSON as unknown as Fn,
    makeString: (value) => (value === null || value === undefined ? '' : String(value)),
  };

  const require = (name: string): Fn => {
    run.required.push(name);
    const api = apis[name];
    if (api && OPEN_APIS.has(name)) return api;
    const permission = API_PERMISSION[name];
    const allEventData = name !== 'getAllEventData' || paramsOf('read_event_data').eventDataAccess === 'any';
    const requestOk = requestApiGrant[name]?.() ?? true;
    if (!api || !permission || !granted.has(permission) || !allEventData || !requestOk) {
      throw new Error(`require('${name}'): API not granted by the permissions`);
    }
    return api;
  };

  const data = {
    ...host.data,
    gtmOnSuccess: () => {
      run.successCalls += 1;
      run.callbacksAtSuccess.push(run.callbacks.length);
    },
    gtmOnFailure: () => {
      run.failureCalls += 1;
    },
  };
  const context = vm.createContext({ require, data });
  vm.runInContext(js, context, { timeout: 1000 });
  return run;
}
