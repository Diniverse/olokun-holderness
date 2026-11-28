// British National Grid (EPSG:27700) <-> WGS84 lat/lon.
// Ordnance Survey's Transverse Mercator formulae plus a 7-parameter Helmert
// transform. Accurate to roughly 5 m, which is fine for display; the 3D world
// itself works in grid metres directly, so this is only used to place things
// on the 2D web map.

const deg = Math.PI / 180;
const AIRY = { a: 6377563.396, b: 6356256.909 };
const WGS = { a: 6378137.0, b: 6356752.314245 };
const TM = { F0: 0.9996012717, lat0: 49 * deg, lon0: -2 * deg, N0: -100000, E0: 400000 };
// WGS84 -> OSGB36
const H = { tx: -446.448, ty: 125.157, tz: -542.06, s: 20.4894e-6, rx: -0.1502, ry: -0.247, rz: -0.8421 };

function toCart(lat, lon, e) {
  const e2 = 1 - (e.b * e.b) / (e.a * e.a);
  const nu = e.a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  return [nu * Math.cos(lat) * Math.cos(lon), nu * Math.cos(lat) * Math.sin(lon), (1 - e2) * nu * Math.sin(lat)];
}
function fromCart([x, y, z], e) {
  const e2 = 1 - (e.b * e.b) / (e.a * e.a);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - e2)), prev = 2 * Math.PI;
  while (Math.abs(lat - prev) > 1e-12) {
    const nu = e.a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    prev = lat; lat = Math.atan2(z + e2 * nu * Math.sin(lat), p);
  }
  return [lat, Math.atan2(y, x)];
}
function helmert([x, y, z], sign) {
  const s = 1 + sign * H.s, sec = deg / 3600;
  const rx = sign * H.rx * sec, ry = sign * H.ry * sec, rz = sign * H.rz * sec;
  return [
    sign * H.tx + s * x - rz * y + ry * z,
    sign * H.ty + rz * x + s * y - rx * z,
    sign * H.tz - ry * x + rx * y + s * z,
  ];
}
function meridional(lat) {
  const { a, b } = AIRY, n = (a - b) / (a + b), n2 = n * n, n3 = n2 * n, d = lat - TM.lat0, s = lat + TM.lat0;
  return b * TM.F0 * ((1 + n + 1.25 * n2 + 1.25 * n3) * d
    - (3 * n + 3 * n2 + 2.625 * n3) * Math.sin(d) * Math.cos(s)
    + (1.875 * n2 + 1.875 * n3) * Math.sin(2 * d) * Math.cos(2 * s)
    - (35 / 24) * n3 * Math.sin(3 * d) * Math.cos(3 * s));
}
function terms(lat) {
  const { a, b } = AIRY, e2 = 1 - (b * b) / (a * a);
  const nu = a * TM.F0 / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const rho = a * TM.F0 * (1 - e2) / Math.pow(1 - e2 * Math.sin(lat) ** 2, 1.5);
  return { nu, rho, eta2: nu / rho - 1 };
}

export function toBNG(latDeg, lonDeg) {
  const [lat, lon] = fromCart(helmert(toCart(latDeg * deg, lonDeg * deg, WGS), 1), AIRY);
  const { nu, rho, eta2 } = terms(lat);
  const M = meridional(lat), c = Math.cos(lat), t = Math.tan(lat), sn = Math.sin(lat);
  const I = M + TM.N0, II = nu / 2 * sn * c, III = nu / 24 * sn * c ** 3 * (5 - t * t + 9 * eta2);
  const IIIA = nu / 720 * sn * c ** 5 * (61 - 58 * t * t + t ** 4);
  const IV = nu * c, V = nu / 6 * c ** 3 * (nu / rho - t * t);
  const VI = nu / 120 * c ** 5 * (5 - 18 * t * t + t ** 4 + 14 * eta2 - 58 * t * t * eta2);
  const dl = lon - TM.lon0;
  return [TM.E0 + IV * dl + V * dl ** 3 + VI * dl ** 5, I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6];
}

export function fromBNG(E, N) {
  const { a } = AIRY;
  let lat = TM.lat0, M = 0;
  do { lat = (N - TM.N0 - M) / (a * TM.F0) + lat; M = meridional(lat); } while (Math.abs(N - TM.N0 - M) >= 0.00001);
  const { nu, rho, eta2 } = terms(lat), t = Math.tan(lat), sec = 1 / Math.cos(lat), dE = E - TM.E0;
  const VII = t / (2 * rho * nu), VIII = t / (24 * rho * nu ** 3) * (5 + 3 * t * t + eta2 - 9 * t * t * eta2);
  const IX = t / (720 * rho * nu ** 5) * (61 + 90 * t * t + 45 * t ** 4);
  const X = sec / nu, XI = sec / (6 * nu ** 3) * (nu / rho + 2 * t * t);
  const XII = sec / (120 * nu ** 5) * (5 + 28 * t * t + 24 * t ** 4);
  const XIIA = sec / (5040 * nu ** 7) * (61 + 662 * t * t + 1320 * t ** 4 + 720 * t ** 6);
  const oLat = lat - VII * dE ** 2 + VIII * dE ** 4 - IX * dE ** 6;
  const oLon = TM.lon0 + X * dE - XI * dE ** 3 + XII * dE ** 5 - XIIA * dE ** 7;
  const [wl, wo] = fromCart(helmert(toCart(oLat, oLon, AIRY), -1), WGS);
  return [wl / deg, wo / deg];
}
