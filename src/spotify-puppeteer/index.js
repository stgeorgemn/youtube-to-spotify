/* eslint-disable no-loop-func, no-continue, no-restricted-syntax */
/* global document, window, DataTransfer, ClipboardEvent */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer');
const env = require('../environment-variables');
const { compareDates, toLocalDate } = require('../dateutils');
const { LOGS_LOCATION, getLogger } = require('../logger');

const logger = getLogger();

const WIZARD_URL = 'https://creators.spotify.com/pod/dashboard/episode/wizard';
const DASHBOARD_URL = 'https://creators.spotify.com/pod/dashboard/episodes';
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4000;

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getVideoUrl(video) {
  if (video && video.url) {
    return video.url;
  }
  if (video && video.videoId) {
    return `https://www.youtube.com/watch?v=${video.videoId}`;
  }
  return '';
}

function buildEpisodeFields(video) {
  const url = getVideoUrl(video);
  let title = String((video && video.title) || '').trim() || 'New episode';
  if (title.length > MAX_TITLE_LENGTH) {
    title = `${title.slice(0, MAX_TITLE_LENGTH - 1)}…`;
  }

  let description = String((video && video.description) || '').trim();
  if (env.URL_IN_DESCRIPTION && url) {
    description = description ? `${description}\n${url}` : url;
  }
  if (!description) {
    description = url ? `Video: ${url}` : `Episode: ${title}`;
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    logger.info(`-- Description is longer than ${MAX_DESCRIPTION_LENGTH} characters, truncating it`);
    description = `${description.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`;
  }

  return { title, description };
}

async function safeEvaluate(page, pageFunction, ...args) {
  try {
    return await page.evaluate(pageFunction, ...args);
  } catch (err) {
    return null;
  }
}

async function getPageText(page) {
  const text = await safeEvaluate(page, () => (document.body ? document.body.innerText : ''));
  return text || '';
}

async function isWizardReady(page) {
  const result = await safeEvaluate(page, () => {
    const text = document.body ? document.body.innerText : '';
    return Boolean(
      document.querySelector('[data-cy="upload-wizard"]') ||
        document.querySelector('#uploadAreaInput') ||
        text.includes('Upload audio or video') ||
        text.includes('Preview ready!')
    );
  });
  return Boolean(result);
}

async function findVisibleSelector(page, selectors) {
  const selectorList = Array.isArray(selectors) ? selectors : [selectors];
  const found = await safeEvaluate(
    page,
    (list) => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return (
          element.getClientRects().length > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          Number(style.opacity) !== 0
        );
      };
      for (const selector of list) {
        try {
          const elements = Array.from(document.querySelectorAll(selector));
          if (elements.some((element) => isVisible(element) && !element.disabled)) {
            return selector;
          }
        } catch (err) {
          // invalid selector, try next
        }
      }
      return null;
    },
    selectorList
  );
  return found;
}

async function clickSelector(page, selector) {
  await page.evaluate((sel) => {
    const isVisible = (element) => {
      if (!element) return false;
      const style = window.getComputedStyle(element);
      return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const elements = Array.from(document.querySelectorAll(sel));
    const element = elements.find((candidate) => isVisible(candidate) && !candidate.disabled) || elements[0];
    if (!element) {
      throw new Error(`Element not found: ${sel}`);
    }
    element.scrollIntoView({ block: 'center' });
    element.click();
  }, selector);
}

async function waitForVisibleSelector(page, selectors, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const selector = await findVisibleSelector(page, selectors);
    if (selector) {
      return selector;
    }
    await sleep(300);
  }
  return null;
}

async function clickVisibleSelector(page, selectors, timeout = 15000) {
  const selector = await waitForVisibleSelector(page, selectors, timeout);
  if (!selector) {
    throw new Error(`Timed out waiting for selector: ${Array.isArray(selectors) ? selectors.join(', ') : selectors}`);
  }
  await clickSelector(page, selector);
  return selector;
}

async function clickButtonByText(page, text, options = {}) {
  const { exact = true, timeout = 5000, optional = false } = options;
  const target = text.trim().toLowerCase();
  const deadline = Date.now() + timeout;
  let clickedText = null;

  while (Date.now() < deadline) {
    clickedText = await safeEvaluate(
      page,
      (targetText, exactMatch) => {
        const isVisible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          return (
            element.getClientRects().length > 0 &&
            style.visibility !== 'hidden' &&
            style.display !== 'none' &&
            Number(style.opacity) !== 0
          );
        };
        const candidates = Array.from(document.querySelectorAll('button, [role="button"], a')).filter((element) => {
          if (!isVisible(element) || element.disabled || element.getAttribute('aria-disabled') === 'true') {
            return false;
          }
          const value = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          if (!value) return false;
          return exactMatch ? value === targetText : value.includes(targetText);
        });
        if (!candidates.length) {
          return null;
        }
        const element = candidates[0];
        element.scrollIntoView({ block: 'center' });
        element.click();
        return (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
      },
      target,
      exact
    );
    if (clickedText) {
      return clickedText;
    }
    await sleep(300);
  }
  if (optional) {
    return null;
  }
  throw new Error(`Could not find a button with text "${text}"`);
}

async function getInputValue(page, selector) {
  return safeEvaluate(
    page,
    (sel) => {
      const element = document.querySelector(sel);
      return element ? element.value : '';
    },
    selector
  );
}

async function setNativeValueAndDispatch(page, selector, value) {
  await page.evaluate(
    (sel, val) => {
      const element = document.querySelector(sel);
      if (!element) {
        throw new Error(`Element not found: ${sel}`);
      }
      const prototype =
        element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(element, val);
      } else {
        element.value = val;
      }
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    },
    selector,
    value
  );
}

async function fillInput(page, selector, value) {
  await clickVisibleSelector(page, [selector], 15000);
  await page.focus(selector);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  const current = await getInputValue(page, selector);
  if (current) {
    await setNativeValueAndDispatch(page, selector, '');
  }
  if (value.length > 0) {
    await page.type(selector, value);
  }
  let result = await getInputValue(page, selector);
  if (result !== value) {
    await setNativeValueAndDispatch(page, selector, value);
    result = await getInputValue(page, selector);
  }
  if (result !== value) {
    throw new Error(`Could not fill field ${selector}`);
  }
}

async function findDescriptionEditorSelector(page) {
  return safeEvaluate(page, () => {
    const selectors = [
      '#description-text-editor [contenteditable="true"]',
      '#description-text-editor .ql-editor',
      '#description-text-editor[contenteditable="true"]',
      '#description-text-editor textarea',
      'div[role="textbox"][contenteditable="true"]',
      'div[role="textbox"]',
      'textarea[name="description"]',
      '[contenteditable="true"]',
    ];
    const isVisible = (element) => {
      if (!element) return false;
      const style = window.getComputedStyle(element);
      return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    for (const selector of selectors) {
      const elements = Array.from(document.querySelectorAll(selector));
      const visible = elements.find(isVisible);
      if (visible) {
        visible.setAttribute('data-y2s-description-editor', 'true');
        return 'element[data-y2s-description-editor="true"]';
      }
    }
    return null;
  });
}

async function getEditorText(page, selector) {
  return safeEvaluate(
    page,
    (sel) => {
      const element = document.querySelector(sel);
      if (!element) return '';
      if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') {
        return element.value || '';
      }
      return element.innerText || element.textContent || '';
    },
    selector
  );
}

async function fillDescription(page, text) {
  const selector = await findDescriptionEditorSelector(page);
  if (!selector) {
    throw new Error('Could not find the episode description field');
  }
  const elementInfo = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    return {
      tagName: element.tagName,
      isContentEditable: Boolean(element.isContentEditable),
    };
  }, selector);

  if (elementInfo.tagName === 'TEXTAREA' || elementInfo.tagName === 'INPUT') {
    await fillInput(page, selector, text);
    return;
  }

  logger.info('-- Filling description');
  await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    element.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  }, selector);
  await page.keyboard.press('Backspace');

  // Synthetic paste event works with the Quill editor used by Spotify.
  await page.evaluate(
    (sel, value) => {
      const target = document.querySelector(sel);
      target.focus();
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/plain', value);
      const clipboardEvent = new ClipboardEvent('paste', {
        clipboardData: dataTransfer,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(clipboardEvent);
    },
    selector,
    text
  );
  await sleep(600);
  const expectedStart = text.trim().slice(0, 30);
  let currentText = (await getEditorText(page, selector)).trim();
  if (expectedStart && !currentText.includes(expectedStart)) {
    logger.info('-- Paste event did not insert text, using keyboard input');
    await page.evaluate((sel) => {
      const element = document.querySelector(sel);
      element.focus();
      document.execCommand('selectAll', false, null);
    }, selector);
    await page.keyboard.press('Backspace');
    await page.keyboard.sendCharacter(text);
    await sleep(500);
    currentText = (await getEditorText(page, selector)).trim();
  }
  if (expectedStart && !currentText.includes(expectedStart)) {
    await page.evaluate(
      (sel, value) => {
        const element = document.querySelector(sel);
        element.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, value);
      },
      selector,
      text
    );
    await sleep(300);
  }
  await page.keyboard.press('Tab').catch(() => {});
}

async function expandAccordion(page, title) {
  const expanded = await safeEvaluate(
    page,
    (accordionTitle) => {
      const buttons = Array.from(document.querySelectorAll('button[aria-expanded="false"]')).filter((button) => {
        const text = (button.innerText || '').toLowerCase();
        return text.includes(accordionTitle.toLowerCase());
      });
      if (!buttons.length) {
        return false;
      }
      buttons[0].scrollIntoView({ block: 'center' });
      buttons[0].click();
      return true;
    },
    title
  );
  if (expanded) {
    await sleep(500);
  }
  return expanded;
}

async function setSwitchByName(page, name, desiredValue, label) {
  if (!desiredValue) {
    return;
  }
  const exists = await safeEvaluate(
    page,
    (inputName) => Boolean(document.querySelector(`input[name="${inputName}"]`)),
    name
  );
  if (!exists) {
    await expandAccordion(page, 'Additional details');
    await sleep(500);
  }
  const result = await safeEvaluate(
    page,
    (inputName) => {
      const input = document.querySelector(`input[name="${inputName}"]`);
      if (!input) return 'missing';
      if (input.checked) return 'already';
      input.click();
      if (!input.checked) {
        const labelElement = input.closest('label') || input.parentElement;
        if (labelElement) labelElement.click();
      }
      return input.checked ? 'toggled' : 'failed';
    },
    name
  );
  if (result === 'failed') {
    throw new Error(`Spotify did not accept the "${label}" setting`);
  }
  if (result === 'missing') {
    throw new Error(`Could not find the "${label}" setting in the Spotify episode form`);
  }
}

async function waitForDialogsToClose(page, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const dialogsOpen = await safeEvaluate(page, () => {
      const selectors = [
        '[role="dialog"]',
        '[role="alertdialog"]',
        '[data-encore-id="dialogConfirmation"]',
        '[class*="Modal"] [class*="backdrop"]',
      ];
      return selectors.some((selector) =>
        Array.from(document.querySelectorAll(selector)).some((element) => {
          const style = window.getComputedStyle(element);
          return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        })
      );
    });
    if (!dialogsOpen) {
      return;
    }
    await sleep(500);
  }
}

async function postEpisode(youtubeVideoInfo, options = {}) {
  const audioFilePath = options.audioFilePath || env.AUDIO_FILE;
  const thumbnailFilePath = options.thumbnailFilePath || env.THUMBNAIL_FILE;
  const fields = buildEpisodeFields(youtubeVideoInfo);

  let browser;
  let page;

  try {
    logger.info('Launching puppeteer');
    const launchOptions = {
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-blink-features=AutomationControlled',
      ],
      headless: env.PUPPETEER_HEADLESS,
      protocolTimeout: Math.max(env.UPLOAD_TIMEOUT + 60000, 180000),
    };
    if (env.PUPPETEER_EXECUTABLE_PATH) {
      launchOptions.executablePath = env.PUPPETEER_EXECUTABLE_PATH;
    }
    browser = await puppeteer.launch(launchOptions);

    page = await browser.newPage();
    if (env.USER_AGENT) {
      await page.setUserAgent(env.USER_AGENT);
    }
    await page.setViewport({ width: 1600, height: 1000 });
    page.setDefaultTimeout(env.WAIT_TIMEOUT);
    page.setDefaultNavigationTimeout(Math.max(env.WAIT_TIMEOUT, 60000));

    logger.info('Opening Spotify for Creators episode wizard');
    await page.goto(WIZARD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(2000);

    logger.info('Setting cookie banner acceptance');
    await setAcceptedCookieBannerDate();

    logger.info('Setting language to English');
    await setLanguageToEnglish();

    logger.info('Logging in to Spotify');
    await loginAndWaitForNewEpisodeWizard();

    logger.info('Setting language to English after login');
    await setLanguageToEnglish();
    await waitForWizardReady();

    logger.info('Uploading audio file');
    await uploadEpisode();

    logger.info('Waiting for episode details form');
    await clickVisibleSelector(page, ['#title-input'], env.WAIT_TIMEOUT);
    await sleep(1500);

    let thumbnailUploaded = false;
    if (env.LOAD_THUMBNAIL) {
      thumbnailUploaded = await tryUploadThumbnailOnDetails();
    }

    logger.info('Filling required podcast details');
    await fillDetails();
    await setSwitchByName(page, 'podcastEpisodeIsExplicit', env.IS_EXPLICIT, 'Explicit content');
    await setSwitchByName(page, 'podcastEpisodeContainsSponsoredContent', env.IS_SPONSORED, 'Promotional content');

    let scheduleRequested = await configurePublishDateIfPresent();

    logger.info('Going to Review and publish step');
    await goToReviewStep();

    if (scheduleRequested === null) {
      scheduleRequested = await configurePublishDateIfPresent();
    }

    if (env.LOAD_THUMBNAIL && !thumbnailUploaded) {
      thumbnailUploaded = await tryUploadThumbnailOnReview();
      if (!thumbnailUploaded) {
        throw new Error('Could not find the episode art/thumbnail upload control');
      }
    }

    logger.info('Save draft or schedule or publish');
    await saveDraftOrScheduleOrPublish(Boolean(scheduleRequested));

    /*
     * Workaround for the problem where an episode is sometimes saved as a draft
     * with title "Untitled" and no other metadata: open the episodes dashboard
     * right after the episode is published/scheduled.
     */
    await goToDashboard();

    logger.info('Yay');
  } catch (err) {
    logger.info(`Unable to post episode to spotify: ${err}`);
    if (page !== undefined) {
      try {
        fs.mkdirSync(LOGS_LOCATION, { recursive: true });
        const screenshotPath = path.join(LOGS_LOCATION, 'screenshot.png');
        await page.screenshot({ type: 'png', path: screenshotPath });
        logger.info(`Screenshot saved to ${screenshotPath}`);
      } catch (screenshotErr) {
        logger.info(`Unable to take failure screenshot: ${screenshotErr.message}`);
      }
    }
    throw new Error(`Unable to post episode to spotify: ${err}`);
  } finally {
    if (browser !== undefined) {
      await browser.close().catch(() => {});
    }
  }

  async function setAcceptedCookieBannerDate() {
    const value = new Date().toISOString();
    const cookie = { name: 'OptanonAlertBoxClosed', value };
    await page.setCookie({ ...cookie, url: 'https://creators.spotify.com' }).catch(() => {});
    await page.setCookie({ ...cookie, url: 'https://accounts.spotify.com' }).catch(() => {});
  }

  async function setLanguageToEnglish() {
    try {
      const languageButton = await findVisibleSelector(page, [
        'button[aria-label="Change language"]',
        '[data-testid="language-switcher-button"]',
      ]);
      if (!languageButton) {
        return;
      }
      await clickSelector(page, languageButton);
      await clickVisibleSelector(
        page,
        ['[data-testid="language-option-en"]', 'a[data-testid="language-option-en"]'],
        5000
      );
      await sleep(1000);
      logger.info('-- Language set to English');
    } catch (err) {
      logger.info(`-- Could not change language to English, continuing: ${err.message}`);
    }
  }

  async function waitForWizardReady() {
    const deadline = Date.now() + Math.max(env.WAIT_TIMEOUT, 60000);
    while (Date.now() < deadline) {
      if (await isWizardReady(page)) {
        return;
      }
      await sleep(500);
    }
    const text = await getPageText(page);
    throw new Error(
      `Timed out waiting for the Spotify episode wizard. URL: ${page.url()}. Page text: ${text.slice(0, 500)}`
    );
  }

  async function loginAndWaitForNewEpisodeWizard() {
    const deadline = Date.now() + Math.max(env.WAIT_TIMEOUT * 2, 120000);
    let submitClicks = 0;
    let passwordOptionClicks = 0;
    let continueClicks = 0;
    let passwordLoginRequested = false;
    let lastLogAt = 0;

    if (!env.SPOTIFY_EMAIL || !env.SPOTIFY_PASSWORD) {
      throw new Error('SPOTIFY_EMAIL and SPOTIFY_PASSWORD must be set');
    }

    while (Date.now() < deadline) {
      if (await isWizardReady(page)) {
        logger.info('-- Episode wizard is open');
        return;
      }

      const text = await getPageText(page);
      const currentUrl = page.url();

      // Spotify now shows a passwordless email-code login by default. The "allow_password"
      // parameter opens the email+password form directly and avoids the code-send endpoint.
      const isSpotifyLoginPage = /^https:\/\/accounts\.spotify\.com\/(?:[^/?#]+\/)?login(?:\?|$)/i.test(currentUrl);
      if (isSpotifyLoginPage && !passwordLoginRequested) {
        const passwordFieldVisible = await findVisibleSelector(page, [
          '#password',
          '#login-password',
          'input[name="password"]',
          'input[type="password"]',
        ]);
        if (!passwordFieldVisible) {
          try {
            const passwordLoginUrl = new URL(currentUrl);
            if (!passwordLoginUrl.searchParams.has('allow_password')) {
              passwordLoginUrl.searchParams.set('allow_password', '1');
              passwordLoginUrl.searchParams.set('method', 'password');
              passwordLoginRequested = true;
              logger.info('-- Opening the Spotify password login form');
              await page.goto(passwordLoginUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
              await sleep(1500);
              continue;
            }
          } catch (err) {
            logger.info(`-- Could not build the Spotify password login URL: ${err.message}`);
          }
        }
      }

      if (
        /Incorrect username or password|Incorrect email address or password|Incorrect email address, username or password|Incorrect password|Wrong password|Invalid username or password/i.test(
          text
        )
      ) {
        throw new Error(
          'Spotify login failed: the email or password is incorrect. Check SPOTIFY_EMAIL and SPOTIFY_PASSWORD.'
        );
      }
      if (/Oops! Something went wrong/i.test(text) && /accounts\.spotify\.com\//i.test(currentUrl)) {
        throw new Error(
          `Spotify login failed with an error on the login page. URL: ${currentUrl.split('?')[0]}. ` +
            `Page text: ${text.replace(/\s+/g, ' ').slice(0, 300)}`
        );
      }
      const securityChallengeVisible = await safeEvaluate(page, () => {
        const pageText = document.body ? document.body.innerText : '';
        if (
          /Verify you are human|unusual activity|complete the security check|solve this puzzle|I.m not a robot/i.test(
            pageText
          )
        ) {
          return true;
        }
        const isVisible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            element.getClientRects().length > 0 &&
            style.visibility !== 'hidden' &&
            style.display !== 'none' &&
            rect.width > 50 &&
            rect.height > 30
          );
        };
        const challengeSelectors = [
          'iframe[src*="hcaptcha"]',
          'iframe[src*="/recaptcha/api2/bframe"]',
          'iframe[title*="challenge" i]',
          '.g-recaptcha',
          '.h-captcha',
          '[data-testid*="captcha" i]',
          '[id*="captcha" i]',
        ];
        return challengeSelectors.some((selector) =>
          Array.from(document.querySelectorAll(selector)).some((element) => isVisible(element))
        );
      });
      if (securityChallengeVisible) {
        throw new Error(`Spotify showed a captcha or security check during login. URL: ${page.url()}`);
      }

      const authAcceptSelector = await findVisibleSelector(page, [
        'button[data-testid="auth-accept"]',
        '[data-testid="auth-accept"]',
      ]);
      if (authAcceptSelector) {
        logger.info('-- Accepted Spotify authorization');
        await clickSelector(page, authAcceptSelector);
        await sleep(2000);
        continue;
      }

      const codePromptVisible = /Enter the 6-digit code|6-digit code/i.test(text);
      const codeFieldSelector = await findVisibleSelector(page, [
        'input[autocomplete="one-time-code"]',
        'input[name="code"]',
        'input[name="otp"]',
        'input[inputmode="numeric"][maxlength="6"]',
      ]);
      if (codePromptVisible || codeFieldSelector) {
        if (passwordOptionClicks < 15) {
          const clicked = await clickButtonByText(page, 'Log in with a password', {
            exact: false,
            timeout: 1000,
            optional: true,
          });
          if (clicked) {
            passwordOptionClicks += 1;
            logger.info(`-- Clicking "Log in with a password" (${passwordOptionClicks}/15)`);
            await page.waitForNavigation({ timeout: 5000 }).catch(() => {});
            await sleep(1000);
            continue;
          }
        }
        throw new Error(
          'Spotify asked for a 6-digit verification code sent to your email. This automation cannot read your email. ' +
            'Sign in to Spotify in a browser to verify the device, or use an account without the code prompt, then run again.'
        );
      }

      const usernameSelector = await findVisibleSelector(page, [
        '#username',
        '#login-username',
        'input[name="username"]',
        'input[autocomplete="username"]',
        'input[type="email"]',
      ]);
      const passwordSelector = await findVisibleSelector(page, [
        '#password',
        '#login-password',
        'input[name="password"]',
        'input[type="password"]',
      ]);

      if (usernameSelector) {
        const currentUsername = await getInputValue(page, usernameSelector);
        if (!currentUsername) {
          logger.info('-- Entering Spotify email');
          await fillInput(page, usernameSelector, env.SPOTIFY_EMAIL);
        }
      }
      if (passwordSelector) {
        const currentPassword = await getInputValue(page, passwordSelector);
        if (!currentPassword) {
          logger.info('-- Entering Spotify password');
          await fillInput(page, passwordSelector, env.SPOTIFY_PASSWORD);
        }
      }

      if (usernameSelector || passwordSelector) {
        const loginButton = await findVisibleSelector(page, [
          '#login-button',
          'button[data-testid="login-button"]',
          'button[type="submit"]',
        ]);
        if (loginButton) {
          if (submitClicks >= 20) {
            throw new Error('Spotify login failed after several attempts. Check SPOTIFY_EMAIL and SPOTIFY_PASSWORD.');
          }
          submitClicks += 1;
          await sleep(500);
          await clickSelector(page, loginButton);
          logger.info('-- Submitted Spotify login form');
          await sleep(2500);
          continue;
        }
      }

      const continueClick = await clickButtonByText(page, 'Continue with Spotify', {
        exact: false,
        timeout: 800,
        optional: true,
      });
      if (continueClick) {
        continueClicks += 1;
        logger.info(`-- Clicking "Continue with Spotify" (${continueClicks})`);
        await sleep(3000);
        continue;
      }

      if (Date.now() - lastLogAt > 15000) {
        lastLogAt = Date.now();
        logger.info(`-- Waiting for Spotify login or episode wizard (URL: ${page.url()})`);
      }
      await sleep(1000);
    }

    const text = await getPageText(page);
    throw new Error(
      `Timed out waiting for Spotify login or episode wizard. URL: ${page.url()}. Page text: ${text.slice(0, 500)}`
    );
  }

  async function uploadEpisode() {
    if (!fs.existsSync(audioFilePath)) {
      throw new Error(`Audio file does not exist: ${audioFilePath}`);
    }
    logger.info('-- Waiting 5 seconds before starting upload');
    await sleep(5000);

    let inputSelector = null;
    const inputDeadline = Date.now() + 30000;
    while (Date.now() < inputDeadline && !inputSelector) {
      inputSelector = await safeEvaluate(page, () => {
        const uploadInput = document.querySelector('#uploadAreaInput');
        if (uploadInput) {
          uploadInput.setAttribute('data-y2s-audio-input', 'true');
          return 'input[data-y2s-audio-input="true"]';
        }
        const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter((input) => {
          const accept = (input.getAttribute('accept') || '').toLowerCase();
          return !accept.includes('image');
        });
        if (!inputs.length) return null;
        inputs[0].setAttribute('data-y2s-audio-input', 'true');
        return 'input[data-y2s-audio-input="true"]';
      });
      if (!inputSelector) {
        await sleep(300);
      }
    }
    if (!inputSelector) {
      throw new Error('Could not find the audio file upload input');
    }

    const inputHandle = await page.$(inputSelector);
    if (!inputHandle) {
      throw new Error('Could not find the audio file upload input');
    }
    logger.info(`-- Uploading ${audioFilePath}`);
    await inputHandle.uploadFile(audioFilePath);

    const deadline = Date.now() + env.UPLOAD_TIMEOUT;
    let lastProgressLog = 0;
    while (Date.now() < deadline) {
      const state = await safeEvaluate(page, () => {
        const text = document.body ? document.body.innerText : '';
        const errorMessage =
          text.match(
            /(Something.?s wrong with your file[^\n]*|Invalid file format[^\n]*|This file is too large[^\n]*|This video can.t be published[^\n]*|Upload failed[^\n]*)/
          ) || null;
        return {
          success: text.includes('Preview ready!') || Boolean(document.querySelector('#title-input')),
          error: errorMessage ? errorMessage[1] : '',
          status: (text.match(/(Uploading \(\d+%\)|Uploading[^\n]*|Generating preview|Upload success)/) || [])[1] || '',
        };
      });

      if (state) {
        if (state.success) {
          logger.info('-- Audio file is uploaded');
          await sleep(1500);
          return;
        }
        if (state.error) {
          throw new Error(`Spotify rejected the audio file: ${state.error}`);
        }
        if (state.status && Date.now() - lastProgressLog > 15000) {
          lastProgressLog = Date.now();
          logger.info(`-- Upload status: ${state.status}`);
        }
      }
      await sleep(1000);
    }
    throw new Error(`Timed out waiting for Spotify to finish processing the audio file after ${env.UPLOAD_TIMEOUT} ms`);
  }

  async function fillDetails() {
    logger.info('-- Adding title');
    await sleep(1000);
    await fillInput(page, '#title-input', fields.title);

    logger.info('-- Adding description');
    await fillDescription(page, fields.description);
  }

  async function findImageInputSelector() {
    return safeEvaluate(page, () => {
      document.querySelectorAll('[data-y2s-image-input]').forEach((element) => {
        element.removeAttribute('data-y2s-image-input');
      });
      const inputs = Array.from(document.querySelectorAll('input[type="file"]')).filter((input) => {
        const accept = (input.getAttribute('accept') || '').toLowerCase();
        return (
          input.id !== 'uploadAreaInput' &&
          (accept.includes('image') || accept.includes('.jpg') || accept.includes('.png'))
        );
      });
      if (!inputs.length) return null;
      inputs[0].setAttribute('data-y2s-image-input', 'true');
      return 'input[data-y2s-image-input="true"]';
    });
  }

  async function uploadThumbnailFile(selector) {
    if (!fs.existsSync(thumbnailFilePath)) {
      throw new Error(`Thumbnail file does not exist: ${thumbnailFilePath}`);
    }
    const inputHandle = await page.$(selector);
    if (!inputHandle) {
      throw new Error('Could not find the episode art upload input');
    }
    await inputHandle.uploadFile(thumbnailFilePath);
    await sleep(1500);
    await clickButtonByText(page, 'Save', { exact: true, timeout: 4000, optional: true });
    await clickButtonByText(page, 'Done', { exact: true, timeout: 1500, optional: true });
    await waitForDialogsToClose(page, 15000);
    logger.info('-- Episode art uploaded');
    return true;
  }

  async function tryUploadThumbnailOnDetails() {
    const selector = await findImageInputSelector();
    if (!selector) {
      return false;
    }
    logger.info('-- Uploading episode art');
    return uploadThumbnailFile(selector);
  }

  async function tryUploadThumbnailOnReview() {
    let selector = await findImageInputSelector();
    if (!selector) {
      selector = await safeEvaluate(page, () => {
        const input = document.querySelector('#uploadAreaInput');
        if (!input) return null;
        input.setAttribute('data-y2s-image-input', 'true');
        return 'input[data-y2s-image-input="true"]';
      });
    }
    if (!selector) {
      return false;
    }
    logger.info('-- Uploading episode thumbnail');
    return uploadThumbnailFile(selector);
  }

  async function selectRadio(selector) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const result = await safeEvaluate(
        page,
        (sel) => {
          const input = document.querySelector(sel);
          if (!input) return 'missing';
          if (input.checked) return 'already';
          const labelElement =
            input.closest('label') || (input.id ? document.querySelector(`label[for="${input.id}"]`) : null);
          if (labelElement) labelElement.click();
          if (!input.checked) input.click();
          return input.checked ? 'selected' : 'failed';
        },
        selector
      );
      if (result === 'already' || result === 'selected') {
        await sleep(500);
        return;
      }
      if (result === 'failed') {
        throw new Error(`Could not select option ${selector}`);
      }
      await sleep(300);
    }
    throw new Error(`Could not find option ${selector}`);
  }

  async function publishDateRadiosExist() {
    return Boolean(
      await safeEvaluate(page, () =>
        Boolean(document.querySelector('#publish-date-now') || document.querySelector('#publish-date-schedule'))
      )
    );
  }

  async function configurePublishDateIfPresent() {
    let exists = false;
    const searchDeadline = Date.now() + 2500;
    while (Date.now() < searchDeadline && !exists) {
      exists = await publishDateRadiosExist();
      if (!exists) {
        await sleep(300);
      }
    }
    if (!exists) {
      await expandAccordion(page, 'Schedule');
      await sleep(500);
      exists = await publishDateRadiosExist();
    }
    if (!exists) {
      return null;
    }

    if (!env.SET_PUBLISH_DATE) {
      await selectRadio('#publish-date-now');
      logger.info('-- Publishing now');
      return false;
    }

    const targetDate = toLocalDate(youtubeVideoInfo && youtubeVideoInfo.uploadDate);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const targetDay = targetDate
      ? new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate())
      : null;
    if (!targetDay || targetDay <= today) {
      logger.info('-- Upload date is today or in the past, publishing now instead of scheduling');
      await selectRadio('#publish-date-now');
      return false;
    }

    await selectRadio('#publish-date-schedule');
    await setPublishDate(youtubeVideoInfo.uploadDate);
    const dateDisplay = `${youtubeVideoInfo.uploadDate.monthAsFullWord} ${youtubeVideoInfo.uploadDate.day}, ${youtubeVideoInfo.uploadDate.year}`;
    logger.info(`-- Scheduling publishing for date: ${dateDisplay}`);
    return true;
  }

  async function setPublishDate(date) {
    const clickedDateButton = await safeEvaluate(page, () => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const dateLikeButtons = Array.from(document.querySelectorAll('button')).filter((button) => {
        const value = (button.innerText || '').trim();
        return (
          isVisible(button) &&
          !button.disabled &&
          (/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? \d{4}\b/i.test(value) ||
            /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(value))
        );
      });
      if (dateLikeButtons.length) {
        dateLikeButtons[0].scrollIntoView({ block: 'center' });
        dateLikeButtons[0].click();
        return true;
      }
      const labels = Array.from(document.querySelectorAll('label, span, div')).filter(
        (element) => element.children.length === 0 && (element.textContent || '').trim() === 'Date'
      );
      for (const labelElement of labels) {
        let current = labelElement;
        for (let level = 0; level < 6 && current; level += 1) {
          const button = current.querySelector && current.querySelector('button');
          if (button && isVisible(button)) {
            button.click();
            return true;
          }
          current = current.parentElement;
        }
      }
      return false;
    });
    if (!clickedDateButton) {
      throw new Error('Could not open the publish date calendar');
    }

    const captionSelector =
      'div[class*="CalendarMonth"][data-visible="true"] div[class*="CalendarMonth_caption"] > strong';
    const deadline = Date.now() + 10000;
    let currentDate = null;
    while (Date.now() < deadline) {
      currentDate = await safeEvaluate(
        page,
        (sel) => {
          const element = document.querySelector(sel);
          return element ? element.textContent.trim() : null;
        },
        captionSelector
      );
      if (currentDate) break;
      await sleep(300);
    }
    if (!currentDate) {
      throw new Error('Could not find the publish date calendar');
    }

    const dateForComparison = `${date.monthAsFullWord} ${date.year}`;
    let monthsNavigated = 0;
    while (currentDate !== dateForComparison) {
      if (monthsNavigated >= 48) {
        throw new Error(`Could not navigate the calendar to ${dateForComparison}`);
      }
      const navigationSelector =
        compareDates(dateForComparison, currentDate) === -1
          ? 'div[class*="calendarDatePicker__navIcon--left"]'
          : 'div[class*="calendarDatePicker__navIcon--right"]';
      const navigationButton = await findVisibleSelector(page, [navigationSelector]);
      if (!navigationButton) {
        throw new Error(`Could not find calendar navigation button ${navigationSelector}`);
      }
      await clickSelector(page, navigationButton);
      await sleep(400);
      monthsNavigated += 1;
      currentDate = await safeEvaluate(
        page,
        (sel) => {
          const element = document.querySelector(sel);
          return element ? element.textContent.trim() : null;
        },
        captionSelector
      );
      if (!currentDate) {
        throw new Error('Could not read the publish date calendar caption');
      }
    }

    const dayWithoutLeadingZero = parseInt(date.day, 10);
    const dayClicked = await safeEvaluate(
      page,
      (day) => {
        const calendar = document.querySelector('div[class*="CalendarMonth"][data-visible="true"]');
        if (!calendar) return false;
        const cells = Array.from(calendar.querySelectorAll('td')).filter((cell) => {
          if (cell.getAttribute('aria-disabled') === 'true') return false;
          if (String(cell.className || '').includes('outside-month')) return false;
          const text = (cell.textContent || '').trim();
          return text === String(day);
        });
        const target = cells[0];
        if (!target) return false;
        const clickable = target.querySelector('button') || target;
        clickable.click();
        return true;
      },
      dayWithoutLeadingZero
    );
    if (!dayClicked) {
      throw new Error(`Could not select day ${dayWithoutLeadingZero} in the calendar`);
    }
    await sleep(500);
  }

  async function isReviewStep() {
    const result = await safeEvaluate(page, () => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const buttons = Array.from(document.querySelectorAll('button'));
      return buttons.some((button) => {
        if (!isVisible(button) || button.disabled || button.hasAttribute('aria-expanded')) {
          return false;
        }
        const value = (button.innerText || '').trim();
        return value === 'Publish' || value === 'Schedule';
      });
    });
    return Boolean(result);
  }

  async function collectVisibleErrors() {
    const errors = await safeEvaluate(page, () => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const selectors = [
        '[role="alert"]',
        '[id$="-error-message"]',
        '[id$="-error"]',
        '[id*="error-message"]',
        '[aria-invalid="true"]',
      ];
      const values = [];
      selectors.forEach((selector) => {
        try {
          document.querySelectorAll(selector).forEach((element) => {
            if (isVisible(element)) {
              const value = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
              if (value && value.length < 300 && !values.includes(value)) {
                values.push(value);
              }
            }
          });
        } catch (err) {
          // ignore invalid selector
        }
      });
      return values.slice(0, 5);
    });
    return errors || [];
  }

  async function goToReviewStep() {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await sleep(1000);
      if (await isReviewStep()) {
        return;
      }

      const errors = await collectVisibleErrors();
      if (errors.length > 0 && attempt > 0) {
        throw new Error(`Spotify rejected the episode details: ${errors.join(' | ')}`);
      }

      const clicked = await clickButtonByText(page, 'Next', {
        exact: true,
        timeout: attempt === 0 ? 10000 : 4000,
        optional: true,
      });
      if (!clicked) {
        break;
      }
      logger.info('-- Clicked Next');
      await sleep(2000);
    }

    if (!(await isReviewStep())) {
      const errors = await collectVisibleErrors();
      const text = await getPageText(page);
      throw new Error(
        `Could not reach the Review and publish step.${
          errors.length ? ` Errors: ${errors.join(' | ')}` : ''
        } Page text: ${text.slice(0, 800)}`
      );
    }
  }

  async function clickCloseWizard() {
    const clicked = await safeEvaluate(page, () => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const root = document.querySelector('[data-cy="upload-wizard"]') || document;
      const buttons = Array.from(root.querySelectorAll('button')).filter((button) => {
        if (!isVisible(button)) return false;
        const aria = (button.getAttribute('aria-label') || '').toLowerCase();
        const testId = (button.getAttribute('data-testid') || '').toLowerCase();
        return aria.includes('close') || testId.includes('close');
      });
      if (!buttons.length) {
        return false;
      }
      buttons[0].click();
      return true;
    });
    return Boolean(clicked);
  }

  async function saveDraftOrScheduleOrPublish(scheduleRequested) {
    if (env.SAVE_AS_DRAFT) {
      logger.info('-- Saving draft');
      let clicked = await clickButtonByText(page, 'Save draft', { exact: true, timeout: 2500, optional: true });
      if (!clicked) {
        clicked = await clickButtonByText(page, 'Save changes', { exact: true, timeout: 1000, optional: true });
      }
      if (!clicked) {
        const closed = await clickCloseWizard();
        if (!closed) {
          throw new Error('Could not find the Save draft button or wizard close button');
        }
        await sleep(1000);
        const confirmed =
          (await clickButtonByText(page, 'Save draft', { exact: true, timeout: 8000, optional: true })) ||
          (await clickButtonByText(page, 'Save changes', { exact: true, timeout: 1000, optional: true }));
        if (!confirmed) {
          throw new Error('Could not find the Save draft confirmation button');
        }
      }
    } else if (scheduleRequested) {
      logger.info('-- Scheduling');
      await clickButtonByText(page, 'Schedule', { exact: true, timeout: 15000 });
    } else {
      logger.info('-- Publishing');
      await clickButtonByText(page, 'Publish', { exact: true, timeout: 15000 });
    }

    await waitForSaveSuccess();
  }

  async function clickConfirmDialogButton() {
    return safeEvaluate(page, () => {
      const isVisible = (element) => {
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const labels = ['Publish', 'Schedule', 'Confirm', 'Yes', 'Publish now'];
      const buttons = Array.from(
        document.querySelectorAll(
          '[role="dialog"] button, [role="alertdialog"] button, [data-encore-id="dialogConfirmation"] button'
        )
      ).filter((button) => {
        if (!isVisible(button) || button.disabled) return false;
        return labels.includes((button.innerText || '').trim());
      });
      if (!buttons.length) return false;
      buttons[0].click();
      return true;
    });
  }

  async function waitForSaveSuccess() {
    const deadline = Date.now() + Math.max(env.WAIT_TIMEOUT, 60000) + 30000;
    let confirmationClicked = false;
    while (Date.now() < deadline) {
      const state = await safeEvaluate(page, () => {
        const text = document.body ? document.body.innerText : '';
        const isVisible = (element) => {
          if (!element) return false;
          const style = window.getComputedStyle(element);
          return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const dialogButtons = Array.from(document.querySelectorAll('button')).filter((button) => {
          if (!isVisible(button) || button.disabled) return false;
          const value = (button.innerText || '').trim();
          if (!['Publish', 'Schedule', 'Confirm', 'Yes', 'Publish now'].includes(value)) return false;
          return Boolean(
            button.closest('[role="dialog"], [role="alertdialog"], [data-encore-id="dialogConfirmation"]')
          );
        });
        return {
          url: window.location.href,
          success:
            /(episode (was )?(published|scheduled)|draft (was )?saved|changes saved|published successfully|scheduled successfully)/i.test(
              text
            ),
          error:
            /(something went wrong|we couldn.?t (save|publish)|unable to (save|publish)|failed to (save|publish))/i.test(
              text
            )
              ? text.slice(0, 500)
              : '',
          confirmButton: dialogButtons.length > 0,
        };
      });
      if (!state) {
        await sleep(1000);
        continue;
      }
      if (state.success) {
        logger.info('-- Spotify confirmed the episode was saved');
        await sleep(2000);
        return;
      }
      if (state.url && /\/pod\/dashboard\/episodes(?:[/?#]|$)/.test(state.url)) {
        logger.info('-- Spotify returned to the episodes dashboard, treating the episode as saved');
        await sleep(2000);
        return;
      }
      if (state.error) {
        throw new Error(`Spotify reported an error while saving the episode: ${state.error}`);
      }
      if (state.confirmButton && !confirmationClicked) {
        confirmationClicked = true;
        await clickConfirmDialogButton();
      }
      await sleep(1000);
    }
    throw new Error('Timed out waiting for Spotify to confirm the episode was saved');
  }

  async function goToDashboard() {
    try {
      await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await sleep(3000);
    } catch (err) {
      logger.info(`-- Could not open the episodes dashboard after upload: ${err.message}`);
    }
  }
}

module.exports = {
  postEpisode,
  buildEpisodeFields,
};
