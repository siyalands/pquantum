//! Pollard-rho ECDLP walk engine (WebAssembly core).
//!
//! Field elements are N little-endian 32-bit limbs in Montgomery form with
//! R = 2^(32N). 32-bit limbs are used because wasm32 has a native
//! 32x32->64 multiply (i64.mul) but no 64x64->128 multiply; u128 products
//! compile to a software routine.
//!
//! The walk is defined in miner/README.md ("Walk specification") and must
//! stay bit-identical to src/engines/js-engine.js. Tests compare them.

use std::cell::RefCell;

mod order;

const SENT: u64 = u64::MAX;
const NOFORCE: u32 = u32::MAX;

// ---------------------------------------------------------------- limbs

#[inline(always)]
fn geq<const N: usize>(a: &[u32; N], b: &[u32; N]) -> bool {
    let mut i = N;
    while i > 0 {
        i -= 1;
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}

#[inline(always)]
fn add_raw<const N: usize>(a: &[u32; N], b: &[u32; N]) -> ([u32; N], u32) {
    let mut r = [0u32; N];
    let mut c = 0u64;
    for i in 0..N {
        let s = a[i] as u64 + b[i] as u64 + c;
        r[i] = s as u32;
        c = s >> 32;
    }
    (r, c as u32)
}

#[inline(always)]
fn sub_raw<const N: usize>(a: &[u32; N], b: &[u32; N]) -> ([u32; N], u32) {
    let mut r = [0u32; N];
    let mut br = 0i64;
    for i in 0..N {
        let s = a[i] as i64 - b[i] as i64 + br;
        r[i] = s as u32;
        br = s >> 32; // 0 or -1
    }
    (r, (br != 0) as u32)
}

#[inline(always)]
fn is_zero<const N: usize>(a: &[u32; N]) -> bool {
    a.iter().all(|&w| w == 0)
}

#[inline(always)]
fn lo64<const N: usize>(a: &[u32; N]) -> u64 {
    if N == 1 {
        a[0] as u64
    } else {
        a[0] as u64 | ((a[1] as u64) << 32)
    }
}

fn bitlen<const N: usize>(a: &[u32; N]) -> u32 {
    for i in (0..N).rev() {
        if a[i] != 0 {
            return 32 * i as u32 + (32 - a[i].leading_zeros());
        }
    }
    0
}

// ---------------------------------------------------------------- field

#[derive(Clone, Copy)]
struct Fp<const N: usize> {
    p: [u32; N],
    pinv: u32, // -p^-1 mod 2^32
    one: [u32; N],
    r2: [u32; N],
    pm2: [u32; N],
    halfp1: [u32; N], // (p+1)/2
}

impl<const N: usize> Fp<N> {
    fn new(p: [u32; N]) -> Self {
        let mut inv: u32 = 1;
        for _ in 0..5 {
            inv = inv.wrapping_mul(2u32.wrapping_sub(p[0].wrapping_mul(inv)));
        }
        let mut f = Fp { p, pinv: inv.wrapping_neg(), one: [0; N], r2: [0; N], pm2: [0; N], halfp1: [0; N] };
        let mut x = [0u32; N];
        x[0] = 1;
        for _ in 0..32 * N {
            x = f.add(&x, &x);
        }
        f.one = x;
        for _ in 0..32 * N {
            x = f.add(&x, &x);
        }
        f.r2 = x;
        let mut two = [0u32; N];
        two[0] = 2;
        f.pm2 = sub_raw(&p, &two).0;
        let mut onei = [0u32; N];
        onei[0] = 1;
        let (pp1, c) = add_raw(&p, &onei);
        let mut h = [0u32; N];
        for i in 0..N {
            let hi = if i + 1 < N { pp1[i + 1] } else { c };
            h[i] = (pp1[i] >> 1) | (hi << 31);
        }
        f.halfp1 = h;
        f
    }
    #[inline(always)]
    fn add(&self, a: &[u32; N], b: &[u32; N]) -> [u32; N] {
        let (s, c) = add_raw(a, b);
        if c != 0 || geq(&s, &self.p) {
            sub_raw(&s, &self.p).0
        } else {
            s
        }
    }
    #[inline(always)]
    fn sub(&self, a: &[u32; N], b: &[u32; N]) -> [u32; N] {
        let (d, bw) = sub_raw(a, b);
        if bw != 0 {
            add_raw(&d, &self.p).0
        } else {
            d
        }
    }
    #[inline(always)]
    fn neg(&self, a: &[u32; N]) -> [u32; N] {
        if is_zero(a) {
            *a
        } else {
            sub_raw(&self.p, a).0
        }
    }
    /// Montgomery multiplication (CIOS): a*b/R mod p.
    #[inline(always)]
    fn mul(&self, a: &[u32; N], b: &[u32; N]) -> [u32; N] {
        let mut t = [0u32; N];
        let mut tn: u32 = 0;
        let p0 = self.p[0] as u64;
        for i in 0..N {
            let bi = b[i] as u64;
            let mut c: u64 = 0;
            for j in 0..N {
                let s = t[j] as u64 + (a[j] as u64) * bi + c;
                t[j] = s as u32;
                c = s >> 32;
            }
            let s = tn as u64 + c;
            let tn0 = s as u32;
            let tn1 = (s >> 32) as u32;
            let m = t[0].wrapping_mul(self.pinv) as u64;
            let s = t[0] as u64 + m * p0;
            let mut c = s >> 32;
            for j in 1..N {
                let s = t[j] as u64 + m * (self.p[j] as u64) + c;
                t[j - 1] = s as u32;
                c = s >> 32;
            }
            let s = tn0 as u64 + c;
            t[N - 1] = s as u32;
            tn = tn1 + (s >> 32) as u32;
        }
        if tn != 0 || geq(&t, &self.p) {
            sub_raw(&t, &self.p).0
        } else {
            t
        }
    }
    #[inline(always)]
    fn sqr(&self, a: &[u32; N]) -> [u32; N] {
        self.mul(a, a)
    }
    fn pow(&self, a: &[u32; N], e: &[u32; N]) -> [u32; N] {
        let mut r = self.one;
        for i in (0..N).rev() {
            for b in (0..32).rev() {
                r = self.sqr(&r);
                if (e[i] >> b) & 1 == 1 {
                    r = self.mul(&r, a);
                }
            }
        }
        r
    }
    fn inv(&self, a: &[u32; N]) -> [u32; N] {
        self.pow(a, &self.pm2)
    }
    fn to_mont(&self, a: &[u32; N]) -> [u32; N] {
        self.mul(a, &self.r2)
    }
    fn from_mont(&self, a: &[u32; N]) -> [u32; N] {
        let mut o = [0u32; N];
        o[0] = 1;
        self.mul(a, &o)
    }
}

// ------------------------------------------------- scalars mod n (std form)

#[derive(Clone, Copy)]
struct Zn<const N: usize> {
    n: [u32; N],
}
impl<const N: usize> Zn<N> {
    #[inline(always)]
    fn add(&self, a: &[u32; N], b: &[u32; N]) -> [u32; N] {
        let (s, c) = add_raw(a, b);
        if c != 0 || geq(&s, &self.n) {
            sub_raw(&s, &self.n).0
        } else {
            s
        }
    }
    #[inline(always)]
    fn neg(&self, a: &[u32; N]) -> [u32; N] {
        if is_zero(a) {
            *a
        } else {
            sub_raw(&self.n, a).0
        }
    }
}

// ---------------------------------------------------------------- curve

#[derive(Clone, Copy)]
struct Aff<const N: usize> {
    x: [u32; N],
    y: [u32; N],
    inf: bool,
}

/// A point with its representation W = A*G + B*P.
#[derive(Clone, Copy)]
struct Rep<const N: usize> {
    x: [u32; N],
    y: [u32; N],
    a: [u32; N],
    b: [u32; N],
}

struct Curve<const N: usize> {
    f: Fp<N>,
    zn: Zn<N>,
    a: [u32; N], // Montgomery
}

impl<const N: usize> Curve<N> {
    fn aff_dbl(&self, p: &Aff<N>) -> Aff<N> {
        let f = &self.f;
        if p.inf || is_zero(&p.y) {
            return Aff { x: [0; N], y: [0; N], inf: true };
        }
        let x2 = f.sqr(&p.x);
        let num = f.add(&f.add(&f.add(&x2, &x2), &x2), &self.a);
        let den = f.add(&p.y, &p.y);
        let lam = f.mul(&num, &f.inv(&den));
        let x3 = f.sub(&f.sub(&f.sqr(&lam), &p.x), &p.x);
        let y3 = f.sub(&f.mul(&lam, &f.sub(&p.x, &x3)), &p.y);
        Aff { x: x3, y: y3, inf: false }
    }
    fn aff_add(&self, p: &Aff<N>, q: &Aff<N>) -> Aff<N> {
        let f = &self.f;
        if p.inf {
            return *q;
        }
        if q.inf {
            return *p;
        }
        if p.x == q.x {
            if p.y == q.y {
                return self.aff_dbl(p);
            }
            return Aff { x: [0; N], y: [0; N], inf: true };
        }
        let lam = f.mul(&f.sub(&q.y, &p.y), &f.inv(&f.sub(&q.x, &p.x)));
        let x3 = f.sub(&f.sub(&f.sqr(&lam), &p.x), &q.x);
        let y3 = f.sub(&f.mul(&lam, &f.sub(&p.x, &x3)), &p.y);
        Aff { x: x3, y: y3, inf: false }
    }
    // Jacobian (X,Y,Z), Z==0 is infinity.
    fn jdbl(&self, x: &[u32; N], y: &[u32; N], z: &[u32; N]) -> ([u32; N], [u32; N], [u32; N]) {
        let f = &self.f;
        if is_zero(z) || is_zero(y) {
            return (f.one, f.one, [0; N]);
        }
        let yy = f.sqr(y);
        let s = f.mul(x, &yy);
        let s = f.add(&s, &s);
        let s = f.add(&s, &s);
        let zz = f.sqr(z);
        let xx = f.sqr(x);
        let m = f.add(&f.add(&f.add(&xx, &xx), &xx), &f.mul(&self.a, &f.sqr(&zz)));
        let x3 = f.sub(&f.sqr(&m), &f.add(&s, &s));
        let yyyy = f.sqr(&yy);
        let y8 = f.add(&yyyy, &yyyy);
        let y8 = f.add(&y8, &y8);
        let y8 = f.add(&y8, &y8);
        let y3 = f.sub(&f.mul(&m, &f.sub(&s, &x3)), &y8);
        let yz = f.mul(y, z);
        let z3 = f.add(&yz, &yz);
        (x3, y3, z3)
    }
    fn jadd(&self, x1: &[u32; N], y1: &[u32; N], z1: &[u32; N], q: &Aff<N>) -> ([u32; N], [u32; N], [u32; N]) {
        let f = &self.f;
        if q.inf {
            return (*x1, *y1, *z1);
        }
        if is_zero(z1) {
            return (q.x, q.y, f.one);
        }
        let zz = f.sqr(z1);
        let h = f.sub(&f.mul(&q.x, &zz), x1);
        let r = f.sub(&f.mul(&q.y, &f.mul(z1, &zz)), y1);
        if is_zero(&h) {
            if is_zero(&r) {
                return self.jdbl(x1, y1, z1);
            }
            return (f.one, f.one, [0; N]);
        }
        let hh = f.sqr(&h);
        let hhh = f.mul(&h, &hh);
        let v = f.mul(x1, &hh);
        let x3 = f.sub(&f.sub(&f.sqr(&r), &hhh), &f.add(&v, &v));
        let y3 = f.sub(&f.mul(&r, &f.sub(&v, &x3)), &f.mul(y1, &hhh));
        (x3, y3, f.mul(z1, &h))
    }
    fn smul(&self, k: &[u32; N], p: &Aff<N>) -> Aff<N> {
        let f = &self.f;
        let (mut x, mut y, mut z) = (f.one, f.one, [0u32; N]);
        for i in (0..N).rev() {
            for b in (0..32).rev() {
                let t = self.jdbl(&x, &y, &z);
                x = t.0;
                y = t.1;
                z = t.2;
                if (k[i] >> b) & 1 == 1 {
                    let t = self.jadd(&x, &y, &z, p);
                    x = t.0;
                    y = t.1;
                    z = t.2;
                }
            }
        }
        if is_zero(&z) {
            return Aff { x: [0; N], y: [0; N], inf: true };
        }
        let zi = f.inv(&z);
        let zi2 = f.sqr(&zi);
        Aff { x: f.mul(&x, &zi2), y: f.mul(&y, &f.mul(&zi2, &zi)), inf: false }
    }
    #[inline(always)]
    fn canon(&self, r: &mut Rep<N>) {
        if geq(&r.y, &self.f.halfp1) {
            r.y = self.f.neg(&r.y);
            r.a = self.zn.neg(&r.a);
            r.b = self.zn.neg(&r.b);
        }
    }
}

// ---------------------------------------------------------------- engine

trait Eng {
    fn add_walks(&mut self, io: &[u32], count: usize) -> i32;
    fn add_walks_seq(&mut self, io: &[u32], count: usize) -> i32;
    fn run(&mut self, steps: u32, out: &mut Vec<u32>) -> u32;
    fn export(&self, io: &mut Vec<u32>) -> usize;
    fn clear(&mut self);
    fn walks(&self) -> usize;
    fn stat(&self, i: u32) -> f64;
    fn export_state(&self, io: &mut Vec<u32>) -> usize;
    fn export_table(&self, io: &mut Vec<u32>) -> usize;
}

struct Engine<const N: usize> {
    c: Curve<N>,
    g: Aff<N>,
    pt: Aff<N>,
    tx: Vec<[u32; N]>,
    ty: Vec<[u32; N]>,
    tc: Vec<[u32; N]>,
    td: Vec<[u32; N]>,
    rmask: u64,
    dshift: u32,
    dmask: u64,
    max_len: u64,
    nbits: u32,
    // walks
    w: Vec<Rep<N>>,
    h1: Vec<u64>,
    h2: Vec<u64>,
    h3: Vec<u64>,
    len: Vec<u64>,
    force: Vec<u32>,
    // scratch
    dx: Vec<[u32; N]>,
    pre: Vec<[u32; N]>,
    jj: Vec<u32>,
    rng: u64,
    st_steps: f64,
    st_esc2: f64,
    st_esc4: f64,
    st_restart: f64,
    st_dps: f64,
}

fn rd<const N: usize>(io: &[u32], off: usize) -> [u32; N] {
    let mut r = [0u32; N];
    r.copy_from_slice(&io[off..off + N]);
    r
}

impl<const N: usize> Engine<N> {
    fn new(io: &[u32], r: usize, dbits: u32, seed: u64) -> Option<Self> {
        let p: [u32; N] = rd(io, 0);
        let n: [u32; N] = rd(io, N);
        let f = Fp::new(p);
        let c = Curve { f, zn: Zn { n }, a: f.to_mont(&rd(io, 2 * N)) };
        let g = Aff { x: f.to_mont(&rd(io, 3 * N)), y: f.to_mont(&rd(io, 4 * N)), inf: false };
        let pt = Aff { x: f.to_mont(&rd(io, 5 * N)), y: f.to_mont(&rd(io, 6 * N)), inf: false };
        let mut e = Engine {
            c,
            g,
            pt,
            tx: Vec::with_capacity(r),
            ty: Vec::with_capacity(r),
            tc: Vec::with_capacity(r),
            td: Vec::with_capacity(r),
            rmask: (r as u64) - 1,
            dshift: r.trailing_zeros(),
            dmask: if dbits >= 64 { u64::MAX } else { (1u64 << dbits) - 1 },
            max_len: 1u64 << (dbits + 4).min(62).max(6),
            nbits: bitlen(&n),
            w: Vec::new(),
            h1: Vec::new(),
            h2: Vec::new(),
            h3: Vec::new(),
            len: Vec::new(),
            force: Vec::new(),
            dx: Vec::new(),
            pre: Vec::new(),
            jj: Vec::new(),
            rng: seed ^ 0x9E37_79B9_7F4A_7C15,
            st_steps: 0.0,
            st_esc2: 0.0,
            st_esc4: 0.0,
            st_restart: 0.0,
            st_dps: 0.0,
        };
        let base = 7 * N;
        for j in 0..r {
            let cj: [u32; N] = rd(io, base + 2 * N * j);
            let mut dj: [u32; N] = rd(io, base + 2 * N * j + N);
            // spec: if c_j G + d_j P is infinity, use d_j + 1 (repeat)
            let mut one = [0u32; N];
            one[0] = 1;
            let mut q = e.c.aff_add(&e.c.smul(&cj, &e.g), &e.c.smul(&dj, &e.pt));
            let mut guard = 0;
            while q.inf {
                dj = e.c.zn.add(&dj, &one);
                q = e.c.aff_add(&e.c.smul(&cj, &e.g), &e.c.smul(&dj, &e.pt));
                guard += 1;
                if guard > 4 {
                    return None;
                }
            }
            e.tx.push(q.x);
            e.ty.push(q.y);
            e.tc.push(cj);
            e.td.push(dj);
        }
        Some(e)
    }

    fn next_u64(&mut self) -> u64 {
        // splitmix64
        self.rng = self.rng.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.rng;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn rand_scalar(&mut self) -> [u32; N] {
        let vb = self.nbits.saturating_sub(1);
        let mut s = [0u32; N];
        for k in 0..N {
            let lo = 32 * k as u32;
            let w = self.next_u64() as u32;
            s[k] = if lo + 32 <= vb {
                w
            } else if lo < vb {
                w & ((1u32 << (vb - lo)) - 1)
            } else {
                0
            };
        }
        if is_zero(&s) {
            s[0] = 1;
        }
        s
    }

    fn start(&self, a: &[u32; N], b: &[u32; N]) -> Option<Rep<N>> {
        let q = self.c.aff_add(&self.c.smul(a, &self.g), &self.c.smul(b, &self.pt));
        if q.inf {
            return None;
        }
        let mut r = Rep { x: q.x, y: q.y, a: *a, b: *b };
        self.c.canon(&mut r);
        Some(r)
    }

    fn reset_walk(&mut self, i: usize, r: Rep<N>) {
        self.w[i] = r;
        self.h1[i] = SENT;
        self.h2[i] = SENT;
        self.h3[i] = SENT;
        self.len[i] = 0;
        self.force[i] = NOFORCE;
    }

    fn restart(&mut self, i: usize) {
        self.st_restart += 1.0;
        loop {
            let a = self.rand_scalar();
            let b = self.rand_scalar();
            if let Some(r) = self.start(&a, &b) {
                self.reset_walk(i, r);
                return;
            }
        }
    }

    /// One unbatched, unforced walk step (used by cycle escape).
    fn step1(&self, r: &Rep<N>) -> Option<Rep<N>> {
        let j = (lo64(&r.x) & self.rmask) as usize;
        let q = self.c.aff_add(&Aff { x: r.x, y: r.y, inf: false }, &Aff { x: self.tx[j], y: self.ty[j], inf: false });
        if q.inf {
            return None;
        }
        let mut o = Rep { x: q.x, y: q.y, a: self.c.zn.add(&r.a, &self.tc[j]), b: self.c.zn.add(&r.b, &self.td[j]) };
        self.c.canon(&mut o);
        Some(o)
    }

    /// Escape from a fruitless cycle of length l whose point q1 was just reached.
    fn escape(&self, q1: Rep<N>, l: usize) -> Option<Rep<N>> {
        let mut best = q1;
        let mut cur = q1;
        for _ in 1..l {
            cur = self.step1(&cur)?;
            if !geq(&cur.x, &best.x) {
                best = cur;
            }
        }
        let d = self.c.aff_dbl(&Aff { x: best.x, y: best.y, inf: false });
        if d.inf {
            return None;
        }
        let mut o = Rep { x: d.x, y: d.y, a: self.c.zn.add(&best.a, &best.a), b: self.c.zn.add(&best.b, &best.b) };
        self.c.canon(&mut o);
        Some(o)
    }
}

impl<const N: usize> Eng for Engine<N> {
    fn add_walks(&mut self, io: &[u32], count: usize) -> i32 {
        for k in 0..count {
            let a: [u32; N] = rd(io, 2 * N * k);
            let b: [u32; N] = rd(io, 2 * N * k + N);
            let r = match self.start(&a, &b) {
                Some(r) => r,
                None => return -1,
            };
            self.w.push(r);
            self.h1.push(SENT);
            self.h2.push(SENT);
            self.h3.push(SENT);
            self.len.push(0);
            self.force.push(NOFORCE);
            self.dx.push([0; N]);
            self.pre.push([0; N]);
            self.jj.push(0);
        }
        self.w.len() as i32
    }

    /// Walk i starts at W_0 + i*J with W_0 = a0 G + b0 P, J = ca G + cb P
    /// (coefficients a0 + i ca, b0 + i cb). One affine addition per walk.
    fn add_walks_seq(&mut self, io: &[u32], count: usize) -> i32 {
        let a0: [u32; N] = rd(io, 0);
        let b0: [u32; N] = rd(io, N);
        let ca: [u32; N] = rd(io, 2 * N);
        let cb: [u32; N] = rd(io, 3 * N);
        let mut cur = self.c.aff_add(&self.c.smul(&a0, &self.g), &self.c.smul(&b0, &self.pt));
        let j = self.c.aff_add(&self.c.smul(&ca, &self.g), &self.c.smul(&cb, &self.pt));
        if j.inf {
            return -1;
        }
        let (mut a, mut b) = (a0, b0);
        for k in 0..count {
            if k > 0 {
                cur = self.c.aff_add(&cur, &j);
                a = self.c.zn.add(&a, &ca);
                b = self.c.zn.add(&b, &cb);
            }
            if cur.inf {
                return -1;
            }
            let mut r = Rep { x: cur.x, y: cur.y, a, b };
            self.c.canon(&mut r);
            self.w.push(r);
            self.h1.push(SENT);
            self.h2.push(SENT);
            self.h3.push(SENT);
            self.len.push(0);
            self.force.push(NOFORCE);
            self.dx.push([0; N]);
            self.pre.push([0; N]);
            self.jj.push(0);
        }
        self.w.len() as i32
    }

    fn run(&mut self, steps: u32, out: &mut Vec<u32>) -> u32 {
        let m = self.w.len();
        let mut found = 0u32;
        if m == 0 {
            return 0;
        }
        let f = self.c.f;
        for _ in 0..steps {
            // pass 1: prefix products of dx
            let mut acc = f.one;
            for i in 0..m {
                let j = if self.force[i] != NOFORCE { self.force[i] } else { (lo64(&self.w[i].x) & self.rmask) as u32 };
                self.jj[i] = j;
                let mut d = f.sub(&self.tx[j as usize], &self.w[i].x);
                if is_zero(&d) {
                    d = f.one;
                    self.jj[i] = NOFORCE; // degenerate: restart below
                }
                self.dx[i] = d;
                self.pre[i] = acc;
                acc = f.mul(&acc, &d);
            }
            let mut inv = f.inv(&acc);
            // pass 2: back-substitute and step each walk
            for i in (0..m).rev() {
                let ii = f.mul(&inv, &self.pre[i]);
                inv = f.mul(&inv, &self.dx[i]);
                let j = self.jj[i];
                if j == NOFORCE {
                    self.restart(i);
                    continue;
                }
                let j = j as usize;
                self.force[i] = NOFORCE;
                let w = self.w[i];
                let lam = f.mul(&f.sub(&self.ty[j], &w.y), &ii);
                let x3 = f.sub(&f.sub(&f.sqr(&lam), &w.x), &self.tx[j]);
                let y3 = f.sub(&f.mul(&lam, &f.sub(&w.x, &x3)), &w.y);
                let mut nr = Rep { x: x3, y: y3, a: self.c.zn.add(&w.a, &self.tc[j]), b: self.c.zn.add(&w.b, &self.td[j]) };
                self.c.canon(&mut nr);
                let lo = lo64(&nr.x);
                if lo == self.h1[i] || lo == self.h3[i] {
                    let l = if lo == self.h1[i] { 2 } else { 4 };
                    if l == 2 {
                        self.st_esc2 += 1.0;
                    } else {
                        self.st_esc4 += 1.0;
                    }
                    match self.escape(nr, l) {
                        Some(e) => {
                            self.w[i] = e;
                            self.h1[i] = SENT;
                            self.h2[i] = SENT;
                            self.h3[i] = SENT;
                        }
                        None => {
                            self.restart(i);
                            continue;
                        }
                    }
                } else {
                    self.h3[i] = self.h2[i];
                    self.h2[i] = self.h1[i];
                    self.h1[i] = lo64(&w.x);
                    self.w[i] = nr;
                }
                self.len[i] += 1;
                let cur = self.w[i];
                if (lo64(&cur.x) >> self.dshift) & self.dmask == 0 {
                    out.extend_from_slice(&f.from_mont(&cur.x));
                    out.extend_from_slice(&cur.a);
                    out.extend_from_slice(&cur.b);
                    found += 1;
                    self.force[i] = (cur.a[0] as u64 & self.rmask) as u32;
                    self.len[i] = 0;
                } else if self.len[i] > self.max_len {
                    self.restart(i);
                }
            }
            self.st_steps += m as f64;
        }
        self.st_dps += found as f64;
        found
    }

    fn export(&self, io: &mut Vec<u32>) -> usize {
        io.clear();
        for r in &self.w {
            io.extend_from_slice(&r.a);
            io.extend_from_slice(&r.b);
        }
        self.w.len()
    }

    fn clear(&mut self) {
        self.w.clear();
        self.h1.clear();
        self.h2.clear();
        self.h3.clear();
        self.len.clear();
        self.force.clear();
        self.dx.clear();
        self.pre.clear();
        self.jj.clear();
    }

    fn walks(&self) -> usize {
        self.w.len()
    }

    fn export_state(&self, io: &mut Vec<u32>) -> usize {
        io.clear();
        for r in &self.w {
            io.extend_from_slice(&r.x);
            io.extend_from_slice(&r.y);
            io.extend_from_slice(&r.a);
            io.extend_from_slice(&r.b);
        }
        self.w.len()
    }

    fn export_table(&self, io: &mut Vec<u32>) -> usize {
        io.clear();
        for j in 0..self.tx.len() {
            io.extend_from_slice(&self.tx[j]);
            io.extend_from_slice(&self.ty[j]);
            io.extend_from_slice(&self.tc[j]);
            io.extend_from_slice(&self.td[j]);
        }
        self.tx.len()
    }

    fn stat(&self, i: u32) -> f64 {
        match i {
            0 => self.st_steps,
            1 => self.st_esc2,
            2 => self.st_esc4,
            3 => self.st_restart,
            4 => self.st_dps,
            _ => 0.0,
        }
    }
}

// ---------------------------------------------------------------- exports

thread_local! {
    static IO: RefCell<Vec<u32>> = RefCell::new(Vec::new());
    static OUT: RefCell<Vec<u32>> = RefCell::new(Vec::new());
    static ENG: RefCell<Option<Box<dyn Eng>>> = RefCell::new(None);
}

/// Ensure the IO buffer holds `words` u32s and return its address.
#[no_mangle]
pub extern "C" fn io_ptr(words: usize) -> *mut u32 {
    IO.with(|b| {
        let mut b = b.borrow_mut();
        if b.len() < words {
            b.resize(words, 0);
        }
        b.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u32 {
    OUT.with(|b| b.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    OUT.with(|b| b.borrow().len())
}

fn mk(l: usize, io: &[u32], r: usize, d: u32, seed: u64) -> Option<Box<dyn Eng>> {
    macro_rules! m {
        ($n:literal) => {
            Engine::<$n>::new(io, r, d, seed).map(|e| Box::new(e) as Box<dyn Eng>)
        };
    }
    match l {
        1 => m!(1),
        2 => m!(2),
        3 => m!(3),
        4 => m!(4),
        5 => m!(5),
        6 => m!(6),
        7 => m!(7),
        8 => m!(8),
        _ => None,
    }
}

/// IO layout (u32 limbs, little endian, L limbs each, standard form):
/// p, n, a, gx, gy, px, py, then r pairs (c_j, d_j).
#[no_mangle]
pub extern "C" fn init(l: usize, r: usize, dbits: u32, seed_lo: u32, seed_hi: u32) -> i32 {
    if r == 0 || !r.is_power_of_two() {
        return -2;
    }
    let seed = seed_lo as u64 | ((seed_hi as u64) << 32);
    let e = IO.with(|b| mk(l, &b.borrow(), r, dbits, seed));
    match e {
        Some(e) => {
            ENG.with(|g| *g.borrow_mut() = Some(e));
            0
        }
        None => -1,
    }
}

/// IO holds `count` pairs (A, B) of start scalars.
#[no_mangle]
pub extern "C" fn add_walks(count: usize) -> i32 {
    IO.with(|b| ENG.with(|g| g.borrow_mut().as_mut().map_or(-3, |e| e.add_walks(&b.borrow(), count))))
}

/// IO holds a0, b0, ca, cb; adds `count` walks W_0 + i*J (see Engine::add_walks_seq).
#[no_mangle]
pub extern "C" fn add_walks_seq(count: usize) -> i32 {
    IO.with(|b| ENG.with(|g| g.borrow_mut().as_mut().map_or(-3, |e| e.add_walks_seq(&b.borrow(), count))))
}

/// Runs `steps` iterations of every walk. DPs land in OUT as (x, A, B) triples.
#[no_mangle]
pub extern "C" fn run(steps: u32) -> u32 {
    OUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        ENG.with(|g| g.borrow_mut().as_mut().map_or(0, |e| e.run(steps, &mut o)))
    })
}

/// Writes (A, B) of every walk to IO; returns walk count.
#[no_mangle]
pub extern "C" fn export_walks() -> usize {
    IO.with(|b| ENG.with(|g| g.borrow().as_ref().map_or(0, |e| e.export(&mut b.borrow_mut()))))
}

#[no_mangle]
pub extern "C" fn io_addr() -> *const u32 {
    IO.with(|b| b.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn clear_walks() {
    ENG.with(|g| {
        if let Some(e) = g.borrow_mut().as_mut() {
            e.clear()
        }
    })
}

#[no_mangle]
pub extern "C" fn walk_count() -> usize {
    ENG.with(|g| g.borrow().as_ref().map_or(0, |e| e.walks()))
}

#[no_mangle]
pub extern "C" fn stat(i: u32) -> f64 {
    ENG.with(|g| g.borrow().as_ref().map_or(0.0, |e| e.stat(i)))
}

/// Writes (x, y, A, B) of every walk to IO, x/y in Montgomery form (R = 2^(32L)).
#[no_mangle]
pub extern "C" fn export_state() -> usize {
    IO.with(|b| ENG.with(|g| g.borrow().as_ref().map_or(0, |e| e.export_state(&mut b.borrow_mut()))))
}

/// Writes (x, y, c, d) of every jump-table entry to IO, x/y in Montgomery form.
#[no_mangle]
pub extern "C" fn export_table() -> usize {
    IO.with(|b| ENG.with(|g| g.borrow().as_ref().map_or(0, |e| e.export_table(&mut b.borrow_mut()))))
}

/// Group order by baby-step giant-step (see order.rs for the IO layout).
/// Results are written to IO[0..8]: status, sign_neg, i lo, i hi, |j|, j_neg, ops lo, ops hi.
/// Returns the status (0 found, 1 composite order detected, 2 not found, 3 bad input, -1 bad limb count).
#[no_mangle]
pub extern "C" fn order_count(l: usize) -> i32 {
    IO.with(|b| {
        let mut b = b.borrow_mut();
        macro_rules! m {
            ($n:literal) => {
                order::count_order::<$n>(&b)
            };
        }
        let r = match l {
            1 => m!(1),
            2 => m!(2),
            3 => m!(3),
            4 => m!(4),
            _ => return -1,
        };
        if b.len() < 8 {
            b.resize(8, 0);
        }
        b[0] = r.status;
        b[1] = r.sign_neg;
        b[2] = r.i as u32;
        b[3] = (r.i >> 32) as u32;
        b[4] = r.jabs;
        b[5] = r.jneg;
        b[6] = r.ops as u32;
        b[7] = (r.ops >> 32) as u32;
        r.status as i32
    })
}
