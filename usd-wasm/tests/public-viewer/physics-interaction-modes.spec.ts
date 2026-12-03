import {expect, test} from './test';
import {stageReady} from './workbench-menus';

const table = `#usda 1.0
(
    defaultPrim = "Table"
    metersPerUnit = 1
    upAxis = "Y"
)
def Xform "Table" {
    def Cube "Carriage" (prepend apiSchemas = ["PhysicsRigidBodyAPI"]) {
        double size = 0.4
        double3 xformOp:translate = (-1, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }
    def Cube "Tool" (prepend apiSchemas = ["PhysicsRigidBodyAPI"]) {
        double size = 0.4
        double3 xformOp:translate = (1, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }
    def PhysicsPrismaticJoint "X" {
        uniform token physics:axis = "X"
        rel physics:body1 = </Table/Carriage>
        point3f physics:localPos0 = (-1, 0, 0)
        float physics:lowerLimit = -0.5
        float physics:upperLimit = 0.5
    }
    def PhysicsPrismaticJoint "Y" {
        uniform token physics:axis = "Y"
        rel physics:body0 = </Table/Carriage>
        rel physics:body1 = </Table/Tool>
        point3f physics:localPos0 = (2, 0, 0)
        float physics:lowerLimit = -0.5
        float physics:upperLimit = 0.5
    }
}
`;

test('body drags switch from IK to FK and visible helpers can target a single joint in IK mode', async ({page}) => {
    await page.route(url => url.pathname === '/two-axis-table.usda',
        route => route.fulfill({body:table, contentType:'text/plain'}));
    await page.goto('/?workspace=studio&viewer=three&render=basic&file=/two-axis-table.usda');
    await stageReady(page);
    await page.evaluate(() => {
        const w = window as any;
        w.usdWorkbench.openPanel('simulation');
        w.camera.position.set(0, 0, 9);
        w._controls.target.set(0, 0, 0);
        w._controls.update();
    });
    const controls = page.locator('#usd-physics-controls');
    const mode = controls.getByRole('combobox', {name:'Drag mode'});
    const helperDrag = controls.getByRole('checkbox', {name:'Drag joint helpers'});
    await expect(mode).toHaveValue('ik');
    await expect(helperDrag).not.toBeChecked();
    await controls.getByRole('button', {name:'Interact', exact:true}).click();
    await expect(controls.getByRole('button', {name:'Interact', exact:true})).toHaveAttribute('aria-pressed', 'true');
    const values = () => page.evaluate(() => {
        const mechanism = (window as any).usdPhysics.simulation;
        return [mechanism.getJointValue('/Table/X'), mechanism.getJointValue('/Table/Y')];
    });
    const resetPose = () => page.evaluate(() => {
        const mechanism = (window as any).usdPhysics.simulation;
        mechanism.setJointValue('/Table/X', 0);
        mechanism.setJointValue('/Table/Y', 0);
    });
    const screen = (coordinates: number[][]) => page.evaluate(async coordinates => {
        const {Vector3} = await import('three');
        const {camera, renderer} = window as any;
        const {left, top, width, height} = renderer.domElement.getBoundingClientRect();
        return coordinates.map(([x, y, z]) => {
            const point = new Vector3(x, y, z).project(camera);
            return {x:left + (point.x + 1) * width / 2, y:top + (1 - point.y) * height / 2};
        });
    }, coordinates);
    async function drag(from: {x:number, y:number}, to: {x:number, y:number}) {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await expect(page.locator('.usd-viewport canvas').first()).toHaveCSS('cursor', 'grabbing');
        await page.mouse.move(to.x, to.y, {steps:12});
        await page.mouse.up();
    }
    const [tool, target] = await screen([[1, 0, .2], [1.25, .3, .2]]);
    await drag(tool, target);
    let [x, y] = await values();
    expect(x).toBeCloseTo(.25, 2);
    expect(y).toBeCloseTo(.3, 2);

    await resetPose();
    await mode.selectOption('fk');
    await drag(tool, target);
    [x, y] = await values();
    expect(x).toBeCloseTo(0, 5);
    expect(y).toBeCloseTo(.3, 2);

    await resetPose();
    await mode.selectOption('ik');
    await controls.getByRole('checkbox', {name:'Joints', exact:true}).check();
    await helperDrag.check();
    const [helper, stop] = await screen([[1, -.37, 0], [.7, .4, 0]]);
    await drag(helper, stop);
    [x, y] = await values();
    expect(x).toBeCloseTo(0, 5);
    expect(y).toBeCloseTo(.5, 5);
});

test('a steam engine crosshead follows the pointer back after overshooting its stroke', async ({page}) => {
    await page.goto('/?workspace=studio&viewer=three&render=basic&file=/test-fixtures/simready/steam-engine.usda');
    await stageReady(page);
    await page.evaluate(() => (window as any).usdWorkbench.openPanel('simulation'));
    const interact = page.locator('#usd-physics-controls').getByRole('button', {name:'Interact', exact:true});
    await interact.click();
    await expect(interact).toHaveAttribute('aria-pressed', 'true');

    const [start, overshoot, reverse] = await page.evaluate(async () => {
        const {Vector3} = await import('three');
        const w = window as any, mechanism = w.usdPhysics.simulation;
        const root = mechanism.root;
        w.camera.position.copy(root.localToWorld(new Vector3(0, .7, 7)));
        w._controls.target.copy(root.localToWorld(new Vector3(0, .7, 0)));
        w._controls.update();
        const rect = w.renderer.domElement.getBoundingClientRect();
        const shoe = mechanism.bodies.get('/SteamEngine/Crosshead').body.translation().clone().add(new Vector3(0,.1,.15));
        return [new Vector3(), new Vector3(-.85,.06,0), new Vector3(.35,-.06,0)].map(offset => {
            const point = root.localToWorld(shoe.clone().add(offset)).project(w.camera);
            return {x:rect.left+(point.x+1)*rect.width/2, y:rect.top+(1-point.y)*rect.height/2};
        });
    });
    const stroke = () => page.evaluate(() => (window as any).usdPhysics.simulation.getJointValue('/SteamEngine/Joints/Guide'));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await expect(page.locator('.usd-viewport canvas').first()).toHaveCSS('cursor', 'grabbing');
    await page.mouse.move(overshoot.x, overshoot.y, {steps:85});
    expect(await stroke()).toBeCloseTo(-.4814, 2);
    await page.mouse.move(start.x, start.y);
    await page.mouse.move(reverse.x, reverse.y, {steps:85});
    expect(await stroke()).toBeCloseTo(.0386, 2);
    await page.mouse.up();
});
