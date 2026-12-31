___TERMS_OF_SERVICE___

By creating or modifying this file you agree to Google Tag Manager's Community
Template Gallery Developer Terms of Service available at
https://developers.google.com/tag-manager/gallery-tos (or such other URL as
Google may provide), as modified from time to time.


___INFO___

{
  "type": "TAG",
  "id": "cvt_temp_public_id",
  "version": 1,
  "securityGroups": [],
  "displayName": "Tagreeve server tag reporter",
  "categories": ["UTILITY"],
  "description": "Reports which server tags ran for each event, with their status, to a Tagreeve test run. Sends no event data. Does nothing for a request without the Tagreeve marker header.",
  "containerContexts": [
    "SERVER"
  ]
}


___TEMPLATE_PARAMETERS___

[
  {
    "type": "TEXT",
    "name": "nameKey",
    "displayName": "Tag name metadata key",
    "simpleValueType": true,
    "defaultValue": "name",
    "help": "The key of the tag metadata that holds the tag name. Turn on \"Include tag name\" in each tag's Additional Tag Metadata with this key."
  },
  {
    "type": "TEXT",
    "name": "selfKey",
    "displayName": "Own tag metadata key",
    "simpleValueType": true,
    "defaultValue": "tagreeveReporter",
    "help": "Add this key with the value 1 to the Additional Tag Metadata of this reporter tag, and of no other tag. The report leaves out the entry that has it."
  }
]


___SANDBOXED_JS_FOR_SERVER___

const addEventCallback = require('addEventCallback');
const getClientName = require('getClientName');
const getContainerVersion = require('getContainerVersion');
const getEventData = require('getEventData');
const getRequestHeader = require('getRequestHeader');
const JSON = require('JSON');
const makeString = require('makeString');
const sendHttpRequest = require('sendHttpRequest');

if (getRequestHeader('x-tagreeve') === '1') {
  const nameKey = data.nameKey || 'name';
  const selfKey = data.selfKey || 'tagreeveReporter';
  const event = getEventData('event_name');
  const client = getClientName();
  const container = getContainerVersion();
  const rawVersion = container.version;
  const version = rawVersion === undefined ? undefined : makeString(rawVersion);

  addEventCallback(function(ctid, eventData) {
    const tags = ((eventData && eventData.tags) || []).filter(function(tag) {
      const mark = tag[selfKey];
      return mark !== '1' && mark !== 1;
    });
    const report = {
      v: 1,
      container: container.containerId,
      event: event,
      version: version,
      client: client,
      tags: tags.map(function(tag) {
        const name = tag[nameKey];
        return {
          id: makeString(tag.id),
          status: tag.status,
          executionTime: tag.executionTime,
          name: typeof name === 'string' ? name : null
        };
      })
    };
    sendHttpRequest('https://collector.tagreeve.invalid/server-tag-report', {
      method: 'POST',
      timeout: 2000,
      headers: {'content-type': 'application/json'}
    }, JSON.stringify(report));
  });
}

// GTM runs the event callback only after every tag of the event, this one included, has completed.
data.gtmOnSuccess();


___SERVER_PERMISSIONS___

[
  {
    "instance": {
      "key": {"publicId": "read_event_metadata", "versionId": "1"},
      "param": []
    },
    "isRequired": true
  },
  {
    "instance": {
      "key": {"publicId": "read_request", "versionId": "1"},
      "param": [
        {"key": "requestAccess", "value": {"type": 1, "string": "specific"}},
        {"key": "headerAccess", "value": {"type": 1, "string": "specific"}},
        {"key": "queryParameterAccess", "value": {"type": 1, "string": "specific"}},
        {"key": "headersAllowed", "value": {"type": 8, "boolean": true}},
        {
          "key": "headerWhitelist",
          "value": {
            "type": 2,
            "listItem": [
              {
                "type": 3,
                "mapKey": [{"type": 1, "string": "headerName"}],
                "mapValue": [{"type": 1, "string": "x-tagreeve"}]
              }
            ]
          }
        }
      ]
    },
    "clientAnnotations": {"isEditedByUser": true},
    "isRequired": true
  },
  {
    "instance": {
      "key": {"publicId": "send_http", "versionId": "1"},
      "param": [
        {"key": "allowedUrls", "value": {"type": 1, "string": "specific"}},
        {
          "key": "urls",
          "value": {
            "type": 2,
            "listItem": [
              {"type": 1, "string": "https://collector.tagreeve.invalid/server-tag-report"}
            ]
          }
        }
      ]
    },
    "clientAnnotations": {"isEditedByUser": true},
    "isRequired": true
  },
  {
    "instance": {
      "key": {"publicId": "read_event_data", "versionId": "1"},
      "param": [
        {"key": "eventDataAccess", "value": {"type": 1, "string": "specific"}},
        {
          "key": "keyPatterns",
          "value": {
            "type": 2,
            "listItem": [
              {"type": 1, "string": "event_name"}
            ]
          }
        }
      ]
    },
    "clientAnnotations": {"isEditedByUser": true},
    "isRequired": true
  },
  {
    "instance": {
      "key": {"publicId": "read_container_data", "versionId": "1"},
      "param": []
    },
    "isRequired": true
  }
]


___TESTS___

scenarios:
- name: Reports the tags of an event once and succeeds
  code: |-
    mock('getRequestHeader', '1');
    mock('getEventData', 'purchase');
    mock('getClientName', 'GA4 (App)');
    mock('getContainerVersion', {containerId: 'GTM-PWTEST1', version: '3'});
    mock('addEventCallback', (callback) => {
      callback('GTM-PWTEST1', {tags: [{id: '11', status: 'success', executionTime: 4, name: 'GA4 - Purchase'}]});
    });
    runCode({nameKey: 'name'});
    assertApi('sendHttpRequest').wasCalled();
    assertApi('gtmOnSuccess').wasCalled();
- name: Does nothing without the marker header
  code: |-
    mock('getRequestHeader', undefined);
    runCode({nameKey: 'name'});
    assertApi('addEventCallback').wasNotCalled();
    assertApi('sendHttpRequest').wasNotCalled();
    assertApi('gtmOnSuccess').wasCalled();
- name: Leaves the reporter's own entry out of the report
  code: |-
    mock('getRequestHeader', '1');
    mock('getEventData', 'purchase');
    mock('getClientName', 'GA4 (App)');
    mock('getContainerVersion', {containerId: 'GTM-PWTEST1', version: '3'});
    mock('addEventCallback', (callback) => {
      callback('GTM-PWTEST1', {tags: [{id: '12', status: 'success', executionTime: 1, name: 'Tagreeve reporter', tagreeveReporter: '1'}, {id: '14', status: 'success', executionTime: 1, name: 'Tagreeve reporter copy', tagreeveReporter: 1}, {id: '11', status: 'success', executionTime: 4, name: 'GA4 - Purchase'}]});
    });
    runCode({nameKey: 'name'});
    assertApi('sendHttpRequest').wasCalledWith('https://collector.tagreeve.invalid/server-tag-report', {method: 'POST', timeout: 2000, headers: {'content-type': 'application/json'}}, '{"v":1,"container":"GTM-PWTEST1","event":"purchase","version":"3","client":"GA4 (App)","tags":[{"id":"11","status":"success","executionTime":4,"name":"GA4 - Purchase"}]}');
    assertApi('gtmOnSuccess').wasCalled();


___NOTES___

Created for Tagreeve test runs in a server container. It needs a Custom trigger on all events. Keep it in a workspace or an environment, not in a published version.
