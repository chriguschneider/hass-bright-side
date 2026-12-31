// Invented plants for the card tests (ADR-0002).

const surface = (name, azimuth, tilt, labels, extra = {}) => ({
  id: name.toLowerCase().replaceAll(' ', '_'),
  name,
  azimuth,
  tilt,
  peak_power: 400 * (labels.length || 5),
  panels: labels.map((label) => ({
    label,
    power: `sensor.${name}_${label}`.toLowerCase().replaceAll(/[ .]/g, '_'),
    shading: null,
    performance: null,
  })),
  power: labels.length ? null : `sensor.${name}`.toLowerCase().replaceAll(' ', '_'),
  ...extra,
});
const facade = (name, azimuth) => ({ id: name, name, azimuth, irradiance: `sensor.${name}`, shade: `binary_sensor.${name}` });
export const count = (n) => Array.from({ length: n }, (_, i) => String(i + 1));

export const GABLE = {
  surfaces: [
    surface('South roof', 200, 35, ['1.1', '1.2', '1.3', '2.1', '2.3']),
    surface('North roof', 20, 35, ['1.1', '1.2']),
    surface('Garage', 200, 5, ['1', '2']),
    surface('Balcony', 200, 90, ['1', '2']),
  ],
  facades: [facade('south', 200), facade('east', 110)],
};
export const EAST_WEST = {
  surfaces: [surface('East roof', 95, 30, count(6)), surface('West roof', 275, 30, count(6))],
  facades: [],
};
export const HIP = {
  surfaces: [
    surface('South', 180, 30, ['1.1', '1.2', '1.3']),
    surface('East', 90, 30, ['1.1', '1.2']),
    surface('West', 270, 30, ['1.1', '1.2']),
    surface('North', 0, 30, ['1.1']),
  ],
  facades: [],
};
export const FLAT = {
  surfaces: [surface('Flat east', 90, 10, count(4)), surface('Flat west', 270, 10, count(4))],
  facades: [],
};
export const STRINGS = {
  surfaces: [surface('South string', 180, 30, []), surface('North string', 0, 30, [])],
  facades: [],
};
export const BARN = { surfaces: [surface('Barn', 180, 20, count(40))], facades: [] };
