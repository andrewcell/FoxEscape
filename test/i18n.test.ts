import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chooseLanguage, t } from '../web/i18n.ts';
import { chooseTheme } from '../web/theme.ts';
import { messages } from '../web/messages.ts';

test('theme selection accepts only supported themes', () => {
  assert.equal(chooseTheme(null), 'classic');
  assert.equal(chooseTheme('other'), 'classic');
  for (const theme of ['classic', 'flat', 'glass', 'gingerbread', 'cheetah', 'australis']) assert.equal(chooseTheme(theme), theme);
});

test('use a saved language or the first supported browser language', () => {
  assert.equal(chooseLanguage('ko', ['en-US']), 'ko');
  assert.equal(chooseLanguage('en', ['ko-KR']), 'en');
  assert.equal(chooseLanguage(null, ['ja', 'ko-KR', 'en']), 'ko');
  assert.equal(chooseLanguage('invalid', ['EN-gb', 'ko']), 'en');
  assert.equal(chooseLanguage(null, ['fr']), 'en');
});

test('all pages have two languages with matching interpolation slots', () => {
  const slots = (text: string) => text.match(/\{\d+\}/g)?.sort() ?? [];
  for (const [key, [ko, en]] of Object.entries(messages)) {
    assert.ok(ko.trim() && en.trim(), key);
    assert.deepEqual(slots(ko), slots(en), key);
    assert.doesNotMatch(en, /[가-힣]/, key);
  }
  for (const page of ['index', 'admin', 'account', 'connect']) {
    const html = readFileSync(new URL('../web/' + page + '.html', import.meta.url), 'utf8');
    assert.match(html, /id="language"/);
    assert.match(html, /id="theme"/);
    assert.match(html, /<option value="flat">Flat<\/option>/);
    assert.match(html, /src="\/theme\.js"[\s\S]*href="\/panel\.css"/);
    for (const theme of ['classic', 'flat', 'glass', 'gingerbread', 'cheetah', 'australis']) assert.ok(html.includes('value="' + theme + '"'));
    for (const [, key] of html.matchAll(/data-(?:i18n|aria|placeholder)="([^"]*)"/g)) {
      assert.ok(Object.hasOwn(messages, key), page + ' missing translation for ' + key);
    }
  }
  assert.ok(t('confirmDisconnect', '$& {0}').includes('$& {0}'));
});
