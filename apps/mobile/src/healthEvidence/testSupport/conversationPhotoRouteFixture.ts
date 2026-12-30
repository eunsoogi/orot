import type { ApiKeyProviderId } from '../../providers/apiKey/apiKeyProviderTypes';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { textReply } from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../../providers/apple';
import {
  bindAppleImageInput,
  type AppleImageRequest,
  type AppleImageRoute,
} from '../../providers/apple/imageInput';
import { imageInputPort } from '../../providers/imageInputPort';
import { openPhotoAnalysis } from './conversationPhotoAnalysisFixture';

/** Bind the stock Apple singleton and the exact synthetic selection witness. */
export function appleAnalysisFixture(
  route: AppleImageRoute,
  reply: (request: AppleImageRequest) => Promise<unknown>,
) {
  const apple = appleImageInputFixture({ reply });
  const local = route === 'on-device';
  const original = local ? apple.onDevice : apple.privateCloud;
  const provider = local
    ? appleFoundationModelsProvider
    : applePrivateCloudComputeProvider;
  imageInputPort(provider, original.recipient);
  bindAppleImageInput(() => apple.native);
  let current = true;
  const selected = {
    ...original,
    provider,
    option: { ...original.option, provider },
    onDeviceSelectionWitness: {
      isCurrent: () => current,
      subscribe: () => () => {},
    },
  };
  return {
    apple,
    original,
    selected,
    retire: () => {
      current = false;
    },
  };
}

type Analysis = Awaited<ReturnType<typeof openPhotoAnalysis>>;
type Submission = {
  prompt: string;
  images: readonly string[];
  format: boolean;
};
type Route = (
  many: string,
  one: string,
) => Promise<{
  f: Analysis;
  submissions: () => Submission[];
}>;

/** The exact app adapters remain active; only their terminal transport is scripted. */
const plan: Route = async (many, one) => {
  const f = await openPhotoAnalysis({
    reply: images => (images.length > 1 ? many : one),
  });
  await f.approve();
  return {
    f,
    submissions: () =>
      f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) => ({
        prompt: directPhoto.text,
        images:
          'jpegBase64s' in directPhoto
            ? directPhoto.jpegBase64s
            : [directPhoto.jpegBase64],
        format: false,
      })),
  };
};

const api =
  (vendor: ApiKeyProviderId, structured = false): Route =>
  async (many, one) => {
    const reply = (text: string) => ({
      status: 200,
      json: textReply(vendor, text),
    });
    const route = photoSelection(vendor, reply(many), true, {
      later: [reply(one)],
      structured,
    });
    const f = await openPhotoAnalysis({}, route.selected);
    await f.approve();
    return {
      f,
      submissions: () =>
        route.http.requests.map(request => {
          const body = JSON.parse(request.body!);
          const parts =
            vendor === 'anthropic-api'
              ? body.messages[0].content
              : body.contents[0].parts;
          return {
            prompt: parts[parts.length - 1].text,
            images: parts
              .slice(0, -1)
              .map(
                (part: {
                  source?: { data: string };
                  inlineData?: { data: string };
                }) => part.source?.data ?? part.inlineData?.data,
              ),
            format: !!(body.output_config || body.generationConfig),
          };
        }),
    };
  };

const platform =
  (route: AppleImageRoute): Route =>
  async (many, one) => {
    const { apple, selected } = appleAnalysisFixture(route, async request => ({
      text: request.jpegBase64s.length > 1 ? many : one,
    }));
    const f = await openPhotoAnalysis({}, selected);
    if (selected.remoteProcessing) await f.approve();
    return {
      f,
      submissions: () =>
        apple.requests.map(request => ({
          prompt: request.prompt,
          images: request.jpegBase64s,
          format: false,
        })),
    };
  };

export const conversationPhotoReplyRoutes: Readonly<Record<string, Route>> = {
  'ChatGPT Plan': plan,
  'Claude API': api('anthropic-api'),
  'Claude API with schema capability': api('anthropic-api', true),
  'Gemini API': api('gemini-api'),
  'Apple on-device': platform('on-device'),
  'Apple Private Cloud Compute': platform('private-cloud-compute'),
};
