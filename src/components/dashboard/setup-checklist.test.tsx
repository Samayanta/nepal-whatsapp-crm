import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@app-messages';

import { SetupChecklist } from './setup-checklist';
import type { OverviewSetup } from '@/lib/dashboard/overview';

const setup: OverviewSetup = {
  whatsappConnected: false,
  hasContacts: false,
  hasApprovedTemplate: false,
  memberCount: 1,
  hasConversations: false,
  businessNameSet: false,
};

function render(
  props: Omit<Partial<Parameters<typeof SetupChecklist>[0]>, 'setup'> & {
    setup?: Partial<OverviewSetup>;
  } = {}
) {
  const { setup: overrides, ...rest } = props;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SetupChecklist setup={Object.assign({}, setup, overrides)} {...rest} />
    </NextIntlClientProvider>
  );
}

describe('SetupChecklist', () => {
  it('renders the business-name step with an inline rename for admins', () => {
    const html = render({
      currentName: 'owner@example.com',
      canRename: true,
    });

    // Step row exists and is not done.
    expect(html).toContain('Name your business');
    // Inline rename (input + save) instead of a settings link.
    expect(html).toContain('id="business-name-input"');
    expect(html).toContain('value="owner@example.com"');
    expect(html).toContain('Save name');
  });

  it('falls back to the settings link when the viewer cannot rename', () => {
    const html = render({ currentName: 'owner@example.com', canRename: false });

    expect(html).toContain('Name your business');
    expect(html).not.toContain('business-name-input');
    expect(html).toContain('Open settings');
  });

  it('marks the business-name step done once a real name is set', () => {
    const html = render({
      setup: { businessNameSet: true },
      currentName: 'Everest Trails Pvt. Ltd.',
      canRename: true,
    });

    // Done steps render struck-through and drop their action UI.
    expect(html).toContain('line-through');
    expect(html).not.toContain('business-name-input');
    expect(html).toContain('1 of 5 done');
  });

  it('shows the progress out of all five steps', () => {
    const html = render();
    expect(html).toContain('0 of 5 done');
  });
});
