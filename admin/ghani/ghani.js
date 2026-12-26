/* GhaniMachine: the wooden press. The mortar, band and outlet are fixed; everything under "Rotor" is one rigid piece that turns with the
   bullock. Nothing here has its own clock: the machine only moves when the bullock does. */
export const PATH = 2.35; // how far from the centre the bullock walks, in metres

export class GhaniMachine {
  async load(load, mats) {
    const g = await load.model('ghani.glb'); this.group = mats.apply(g.scene); this.rotor = this.group.getObjectByName('Rotor'); this.angle = 0;
    if (!this.rotor) throw new Error('ghani.glb has no “Rotor”'); return this;
  }
  // the one number everything mechanical follows
  turn(angle) { this.angle = angle; this.rotor.rotation.y = angle; }
}
