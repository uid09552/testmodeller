import { AssetsTabComponent } from './assets-tab/assets-tab';
import { ComponentsTabComponent } from './components-tab/components-tab';
import { FlowsTabComponent } from './flows-tab/flows-tab';
import { ZonesTabComponent } from './zones-tab/zones-tab';
import { asset, component, flow, zone } from '../testing/fixtures';
import { byText, fieldByLabel, inputByLabel, mount, optionsOf, pickOption, typeInto } from '../testing/setup';

/** Ticks the Material checkbox with this label (the multi-pick rows and the editors' checkboxes). */
function tick(root: HTMLElement, label: string): void {
  byText(root, 'mat-checkbox', label).querySelector<HTMLInputElement>('input')!.click();
}

describe('architecture tabs', () => {
  describe('Zones', () => {
    it('creates a zone with its trust level', async () => {
      const h = await mount(ZonesTabComponent);
      byText(h.root, 'button', 'Add zone').click();
      await h.settle();
      typeInto(h.root, 'Name', 'Internet');
      await h.settle();
      await pickOption(h.fixture, 'Trust level', '0 — untrusted');
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      const [c] = h.api.writes('createItem');
      expect(c.args[0]).toBe('zones');
      expect(c.args[1]).toEqual(expect.objectContaining({ name: 'Internet', trustLevel: 0 }));
      expect(h.root.textContent).toContain('Internet');
    });

    it('marks a missing name as invalid after a save attempt and says what to do', async () => {
      const h = await mount(ZonesTabComponent);
      byText(h.root, 'button', 'Add zone').click();
      await h.settle();
      expect(fieldByLabel(h.root, 'Name').classList.contains('mat-form-field-invalid')).toBe(false);
      h.api.failNext = { status: 422, message: 'name must not be empty' };
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(fieldByLabel(h.root, 'Name').classList.contains('mat-form-field-invalid')).toBe(true);
      expect(fieldByLabel(h.root, 'Name').querySelector('mat-error')?.textContent).toContain('Enter a name for the zone.');
    });

    it('says that deleting a zone leaves its components without one', async () => {
      const h = await mount(ZonesTabComponent, api => {
        api.data.zones = [zone('z', 'Internal', 3)];
        api.data.components = [component('a', 'A', { zoneId: 'z' }), component('b', 'B', { zoneId: 'z' })];
      });
      expect(h.fixture.componentInstance.deleteText(h.store.zones()[0])).toContain('Its 2 component(s) will have no zone');
      expect(h.root.textContent).toContain('2');
    });
  });

  describe('Components', () => {
    it('offers the types grouped by layer', async () => {
      const h = await mount(ComponentsTabComponent);
      byText(h.root, 'button', 'Add component').click();
      await h.settle();
      const items = await optionsOf(h.fixture, 'Type');
      const layers = items.map(l => l.split(': ')[0]).filter((l, i, all) => all.indexOf(l) === i);
      expect(layers).toEqual(['Client', 'Integration', 'Logic', 'Data', 'Identity and security', 'Platform', 'External']);
      expect(items.find(l => l.includes('CI/CD pipeline'))).toBeDefined();
    });

    it('shows the server\'s reason when a name clashes', async () => {
      const h = await mount(ComponentsTabComponent);
      byText(h.root, 'button', 'Add component').click();
      await h.settle();
      typeInto(h.root, 'Name', 'Web app');
      h.api.failNext = { status: 409, message: "a component named 'Web app' already exists" };
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.root.querySelector('[role="alert"]')?.textContent).toContain("a component named 'Web app' already exists");
    });

    it('links a test component of the project and an asset', async () => {
      const h = await mount(ComponentsTabComponent, api => { api.data.assets = [asset('r', 'Customer records')]; });
      byText(h.root, 'button', 'Add component').click();
      await h.settle();
      typeInto(h.root, 'Name', 'Payments svc');
      await pickOption(h.fixture, 'Component', 'Payments');
      tick(h.root, 'Customer records');
      await h.settle();
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.api.writes('createItem')[0].args[1]).toEqual(expect.objectContaining({
        name: 'Payments svc', linkedComponentId: 'c1', assetIds: ['r'],
      }));
    });

    it('maps a component to a feature of the tree, optionally, and fills in its test component', async () => {
      const h = await mount(ComponentsTabComponent, api => {
        api.data.components = [component('a', 'Payments svc'), component('b', 'Unmapped svc')];
      });
      expect(h.root.querySelectorAll('tbody tr')[1].textContent).toContain('—');
      byText(h.root, 'tbody .et__open', 'Payments svc').click();
      await h.settle();
      expect(await optionsOf(h.fixture, 'Feature')).toEqual(['Not mapped', 'Payments › Pay']);
      await pickOption(h.fixture, 'Feature', 'Payments › Pay');
      await h.settle();
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.api.writes('updateItem')[0].args[3]).toEqual(expect.objectContaining({ linkedFeatureId: 'f1', linkedComponentId: 'c1' }));
      expect(h.root.textContent).toContain('Payments › Pay');
      // The other component stays unmapped: the mapping is optional.
      expect(h.root.querySelectorAll('tbody tr')[1].textContent).not.toContain('Payments › Pay');
    });

    it('names how many flows go with a deleted component', async () => {
      const h = await mount(ComponentsTabComponent, api => {
        api.data.components = [component('a', 'A'), component('b', 'B')];
        api.data.flows = [flow('f1', 'a', 'b'), flow('f2', 'b', 'a')];
      });
      expect(h.fixture.componentInstance.deleteText(h.store.components()[0])).toContain('2 data flow(s)');
    });

    it('shows warnings in the list', async () => {
      const h = await mount(ComponentsTabComponent, api => {
        api.data.components = [component('a', 'Edge', { warnings: [{ code: 'NO_ZONE', message: 'no exposure zone assigned' }] })];
      });
      expect(h.root.textContent).toContain('⚠ no exposure zone assigned');
    });
  });

  describe('Assets', () => {
    it('lists the components that share an asset and links new ones from the asset', async () => {
      const h = await mount(AssetsTabComponent, api => {
        api.data.components = [component('a', 'Customer API', { assetIds: ['r'] }), component('b', 'Reporting')];
        api.data.assets = [asset('r', 'Customer records', { componentIds: ['a'] })];
      });
      h.root.querySelector<HTMLElement>('tbody .et__open')!.click();
      await h.settle();
      tick(h.root, 'Reporting');
      await h.settle();
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      const comp = h.api.writes('updateItem').find(c => c.args[0] === 'components')!;
      expect(comp.args[1]).toBe('b');
      expect((comp.args[3] as { assetIds: string[] }).assetIds).toEqual(['r']);
    });
  });

  describe('Data flows', () => {
    it('filters to flows that cross a trust boundary and shows the crossing', async () => {
      const h = await mount(FlowsTabComponent, api => {
        api.data.components = [component('a', 'Web app'), component('b', 'Customer API'), component('c', 'DB')];
        api.data.flows = [
          flow('f1', 'a', 'b', { crossing: { crosses: true, direction: 'into-more-trusted', fromTrust: 0, toTrust: 3 } }),
          flow('f2', 'b', 'c'),
        ];
      });
      expect(h.root.querySelectorAll('tbody tr')).toHaveLength(2);
      tick(h.root, 'Crosses trust boundary');
      await h.settle();
      const rows = h.root.querySelectorAll('tbody tr');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('Web app → Customer API');
      expect(rows[0].textContent).toContain('⇢ Crosses (0 → 3)');
    });

    it('saves a documented authentication method', async () => {
      const h = await mount(FlowsTabComponent, api => { api.data.components = [component('a', 'A'), component('b', 'B')]; });
      byText(h.root, 'button', 'Add data flow').click();
      await h.settle();
      await pickOption(h.fixture, 'Authentication', 'Method…');
      await h.settle();
      typeInto(h.root, 'Method', 'mTLS');
      await h.settle();
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.api.writes('createItem')[0].args[1]).toEqual(expect.objectContaining({
        sourceId: 'a', targetId: 'b', authentication: 'mTLS', encrypted: 'unknown',
      }));
    });

    it('offers a suggestion for the encryption answer from the protocol and never sets it by itself', async () => {
      const h = await mount(FlowsTabComponent, api => { api.data.components = [component('a', 'A'), component('b', 'B')]; });
      byText(h.root, 'button', 'Add data flow').click();
      await h.settle();
      await h.settle();
      inputByLabel(h.root, 'Protocol').focus();
      typeInto(h.root, 'Protocol', 'HTTP');
      await h.settle();
      const option = [...document.querySelectorAll<HTMLElement>('mat-option')].find(o => o.textContent?.includes('HTTP') && !o.textContent.includes('HTTPS'));
      option!.click();
      await h.settle();
      expect(h.root.textContent).toContain('HTTP does not encrypt by itself.');
      byText(h.root, 'button', 'Save').click();
      await h.settle();
      expect(h.api.writes('createItem')[0].args[1]).toEqual(expect.objectContaining({ protocol: 'http', port: 80, encrypted: 'unknown' }));
    });

    it('asks the assistant for threats of a flow\'s protocol, saving nothing', async () => {
      const h = await mount(FlowsTabComponent, api => {
        api.model = { ...api.model!, aiEnabled: true };
        api.data.components = [component('a', 'A'), component('b', 'B')];
        api.data.flows = [flow('f1', 'a', 'b', { protocol: 'mqtt' })];
      });
      h.fixture.componentInstance.edit(h.store.flows()[0]);
      await h.settle();
      byText(h.root, 'button', 'Propose threats for this protocol').click();
      await h.settle();
      const [req] = h.api.writes('tmRequest');
      expect(req.args[0]).toEqual(expect.objectContaining({ kind: 'tm-threats', targetIds: ['f1'] }));
      expect(h.api.writes('createItem')).toHaveLength(0);
    });
  });
});
