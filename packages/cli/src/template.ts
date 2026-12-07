import { PACKAGE_SERVER_TEMPLATE_FILE, PACKAGE_TEMPLATE_FILE, readServerTagReporterTemplate, readWebTagReporterTemplate } from '@tagreeve/recorder';
import type { Io } from './run.ts';

const WEB_STEPS = [
  'In a GTM workspace, import the text in "template" as a custom tag template.',
  'Add one tag of that type with the trigger in "setup.trigger" (a custom event trigger on the event name ".*" with regex matching on) and the consent setting in "setup.consent".',
  'Turn on "Include tag name" with the key "name" in the Additional Tag Metadata of each tag you want named, or list the names in expectedTags.',
  'Never publish the version.',
  'The --gtm-override file holds gtmAuth, a secret. Do not print it, and do not keep it in your transcript.',
  'Run Tagreeve with --gtm-override.',
  'Check that tags[<container>].reports in the --json output is greater than 0. An entry with reports 0 and a hint means the install failed.',
];

export function webTemplateJson(): object {
  return {
    templateVersion: 1,
    name: 'web',
    fileName: PACKAGE_TEMPLATE_FILE,
    template: readWebTagReporterTemplate(),
    setup: {
      trigger: { type: 'customEvent', eventName: '.*', regex: true },
      consent: 'noAdditionalConsentRequired',
      tagMetadata: { includeTagName: true, key: 'name' },
      publish: false,
    },
    steps: WEB_STEPS,
  };
}

const SERVER_STEPS = [
  'In a GTM server container workspace, import the text in "template" as a custom tag template.',
  'Add one tag of that type with the trigger in "setup.trigger" (All events).',
  'In the Additional Tag Metadata of that tag, add the key and value in "setup.tagMetadata" (tagreeveReporter = 1). Only this reporter tag gets it, no other tag. The report then leaves out its own entry. Without it the reporter counts itself.',
  'Never publish the version.',
  'The server container config is a secret. Do not print it, and do not keep it in your transcript.',
  'Run Tagreeve with --server-container and --server-container-config set to a config built from the workspace preview environment, as "Test an unpublished workspace" in docs/guide/server-container.md says. The live config serves the published version, which does not have the tag.',
  'Check that tags[<container>/server].reports in the --json output is greater than 0. No such entry means the install failed.',
];

export function serverTemplateJson(): object {
  return {
    templateVersion: 1,
    name: 'server',
    fileName: PACKAGE_SERVER_TEMPLATE_FILE,
    template: readServerTagReporterTemplate(),
    setup: {
      trigger: { type: 'allEvents' },
      tagMetadata: { key: 'tagreeveReporter', value: '1' },
      publish: false,
    },
    steps: SERVER_STEPS,
  };
}

export function templateCommand(io: Io, name: 'web' | 'server', json: boolean): number {
  const server = name === 'server';
  const text = server ? readServerTagReporterTemplate() : readWebTagReporterTemplate();
  io.stdout(json ? `${JSON.stringify(server ? serverTemplateJson() : webTemplateJson(), null, 2)}\n` : text);
  return 0;
}
