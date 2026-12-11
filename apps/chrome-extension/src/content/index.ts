import { executeWebsiteCapture } from '../capture/captureOrchestrator.js';
import { SectionSelectorOverlay } from '../capture/sectionSelector.js';
import { CaptureStateMachine } from '../capture/stateMachine.js';
import type { ExtensionMessage } from '../utils/messages.js';

declare global {
  interface Window {
    __WEB2FIGMA_CONTENT_LOADED__?: boolean;
  }
}

if (!window.__WEB2FIGMA_CONTENT_LOADED__) {
  window.__WEB2FIGMA_CONTENT_LOADED__ = true;

  const selectorOverlay = new SectionSelectorOverlay();
  let activeMachine: CaptureStateMachine | null = null;

  const fetchViaBackground = async (url: string) => {
    return new Promise<{ ok: boolean; base64?: string; mimeType?: string; error?: string }>(
      (resolve) => {
        chrome.runtime.sendMessage(
          { type: 'FETCH_ASSET_VIA_BACKGROUND', url } satisfies ExtensionMessage,
          (response) => {
            if (chrome.runtime.lastError || !response) {
              resolve({ ok: false, error: chrome.runtime.lastError?.message ?? 'No response' });
              return;
            }
            resolve(response);
          },
        );
      },
    );
  };

  chrome.runtime.onMessage.addListener((msg: ExtensionMessage, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'PING_CONTENT') {
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'CONTENT_CANCEL_CAPTURE') {
      selectorOverlay.stop();
      if (activeMachine) {
        activeMachine.cancel();
        activeMachine = null;
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'RUN_CAPTURE_IN_CONTENT') {
      selectorOverlay.stop();
      if (activeMachine) activeMachine.cancel('Superseded by new capture.');

      const machine = new CaptureStateMachine();
      activeMachine = machine;

      machine.onProgress((progress) => {
        chrome.runtime.sendMessage({
          type: 'CAPTURE_PROGRESS',
          progress,
        } satisfies ExtensionMessage).catch(() => {});
      });

      executeWebsiteCapture({
        options: msg.options,
        viewportOverride: msg.viewportOverride,
        machine,
        backgroundFetcher: fetchViaBackground,
      })
        .then((document) => {
          activeMachine = null;
          sendResponse({ ok: true, document });
        })
        .catch((err) => {
          activeMachine = null;
          const message = err instanceof Error ? err.message : String(err);
          sendResponse({
            ok: false,
            cancelled: message === 'CAPTURE_CANCELLED',
            error: message === 'CAPTURE_CANCELLED' ? 'Capture cancelled.' : message,
          });
        });

      return true; // Async response
    }

    if (msg.type === 'CONTENT_START_SECTION_PICKER') {
      if (activeMachine) {
        activeMachine.cancel('Switched to section picker.');
        activeMachine = null;
      }

      selectorOverlay.start({
        mode: msg.options.mode === 'multi-section' ? 'multi' : 'single',
        onSelect: (chosenElements) => {
          const machine = new CaptureStateMachine();
          activeMachine = machine;

          machine.onProgress((progress) => {
            chrome.runtime.sendMessage({
              type: 'CAPTURE_PROGRESS',
              progress,
            } satisfies ExtensionMessage).catch(() => {});
          });

          const isMulti = chosenElements.length > 1 || msg.options.mode === 'multi-section';
          executeWebsiteCapture({
            options: {
              ...msg.options,
              mode: isMulti ? 'multi-section' : 'selected-section',
            },
            targetElement: chosenElements.length === 1 ? chosenElements[0] : undefined,
            targetElements: chosenElements.length > 1 ? chosenElements : undefined,
            machine,
            backgroundFetcher: fetchViaBackground,
          })
            .then((document) => {
              activeMachine = null;
              chrome.runtime.sendMessage({
                type: 'SECTION_CAPTURE_COMPLETE',
                document,
              } satisfies ExtensionMessage).catch(() => {});
            })
            .catch((err) => {
              activeMachine = null;
              const message = err instanceof Error ? err.message : String(err);
              chrome.runtime.sendMessage({
                type: 'SECTION_CAPTURE_ERROR',
                error: message,
              } satisfies ExtensionMessage).catch(() => {});
            });
        },
        onCancel: () => {
          chrome.runtime.sendMessage({
            type: 'SECTION_PICKER_CANCELLED',
          } satisfies ExtensionMessage).catch(() => {});
        },
      });

      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
}
