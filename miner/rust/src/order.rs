//! Group-order computation for the per-lock curves (SPEC section 6, miner side).
//!
//! Baby-step giant-step over the Hasse interval for a point Q (the lock's G):
//! find t with (p + 1)·Q = t·Q, |t| <= 2·sqrt(p). Then m = p + 1 − t satisfies
//! m·Q = O. If m is prime, m is the group order (SPEC 6.1 argument); the caller
//! checks that with BigInt. If the order is composite the answer is just some
//! multiple of ord(Q) in the interval, which the caller rejects as not prime.
//!
//! Layout of t: t = s·i·S + j with S = 2m + 1 (m baby steps), j in [−m, m],
//! s = ±1, 0 <= i <= imax. Baby table: low 32 bits of the Montgomery x of j·Q,
//! j = 1..m (x covers ±j). Giant points R ∓ i·S·Q, R = (p+1)·Q. A table hit is
//! confirmed by recomputing j·Q, which also gives the sign of j.
//!
//! All point additions are affine and batched with Montgomery's simultaneous
//! inversion across K lanes (K baby lanes, 2K giant lanes).

use super::*;

#[derive(Default)]
pub(crate) struct OrderResult {
    pub status: u32, // 0 found, 1 ord(Q) <= m (order composite), 2 not found (bug), 3 bad input
    pub sign_neg: u32,
    pub i: u64,
    pub jabs: u32,
    pub jneg: u32,
    pub ops: u64,
}

struct Table {
    keys: Vec<u32>,
    vals: Vec<u32>, // j, 0 = empty
    mask: usize,
}

impl Table {
    fn new(m: usize) -> Self {
        let mut cap = 16usize;
        while cap < 2 * m {
            cap <<= 1;
        }
        Table { keys: vec![0; cap], vals: vec![0; cap], mask: cap - 1 }
    }
    #[inline(always)]
    fn slot(&self, key: u32) -> usize {
        (key.wrapping_mul(0x9E37_79B1) as usize ^ (key >> 7) as usize) & self.mask
    }
    fn insert(&mut self, key: u32, j: u32) {
        let mut s = self.slot(key);
        loop {
            if self.vals[s] == 0 {
                self.keys[s] = key;
                self.vals[s] = j;
                return;
            }
            s = (s + 1) & self.mask; // equal keys are all kept (32-bit keys collide)
        }
    }
}

fn small<const N: usize>(v: u64) -> [u32; N] {
    let mut r = [0u32; N];
    r[0] = v as u32;
    if N > 1 {
        r[1] = (v >> 32) as u32;
    }
    r
}

/// pts[i] += add[sel[i]] for every lane, batched.
fn batch_add<const N: usize>(c: &Curve<N>, pts: &mut [Aff<N>], add: &[Aff<N>], sel: &[u8], dx: &mut [[u32; N]], pre: &mut [[u32; N]]) {
    let f = &c.f;
    let k = pts.len();
    let mut acc = f.one;
    for i in 0..k {
        let d = &add[sel[i] as usize];
        let p = &pts[i];
        let mut v = f.one;
        if !p.inf && !d.inf && p.x != d.x {
            v = f.sub(&d.x, &p.x);
        }
        dx[i] = v;
        pre[i] = acc;
        acc = f.mul(&acc, &v);
    }
    let mut inv = f.inv(&acc);
    for i in (0..k).rev() {
        let ii = f.mul(&inv, &pre[i]);
        inv = f.mul(&inv, &dx[i]);
        let d = add[sel[i] as usize];
        let p = pts[i];
        if p.inf || d.inf || p.x == d.x {
            pts[i] = c.aff_add(&p, &d); // rare: doubling, infinity
            continue;
        }
        let lam = f.mul(&f.sub(&d.y, &p.y), &ii);
        let x3 = f.sub(&f.sub(&f.sqr(&lam), &p.x), &d.x);
        let y3 = f.sub(&f.mul(&lam, &f.sub(&p.x, &x3)), &p.y);
        pts[i] = Aff { x: x3, y: y3, inf: false };
    }
}

fn neg<const N: usize>(c: &Curve<N>, p: &Aff<N>) -> Aff<N> {
    if p.inf {
        *p
    } else {
        Aff { x: p.x, y: c.f.neg(&p.y), inf: false }
    }
}

/// IO (u32 limbs, standard form, N limbs each): p, a, qx, qy, e1 = p + 1, S = 2m + 1;
/// then m, K (lanes), imax lo, imax hi.
pub(crate) fn count_order<const N: usize>(io: &[u32]) -> OrderResult {
    let mut res = OrderResult::default();
    let p: [u32; N] = rd(io, 0);
    if p[0] & 1 == 0 {
        res.status = 3;
        return res;
    }
    let f = Fp::new(p);
    let c = Curve { f, zn: Zn { n: p }, a: f.to_mont(&rd(io, N)) };
    let q = Aff { x: f.to_mont(&rd(io, 2 * N)), y: f.to_mont(&rd(io, 3 * N)), inf: false };
    let e1: [u32; N] = rd(io, 4 * N);
    let sv: [u32; N] = rd(io, 5 * N);
    let m = io[6 * N] as usize;
    let mut k = (io[6 * N + 1] as usize).max(1);
    let imax = io[6 * N + 2] as u64 | ((io[6 * N + 3] as u64) << 32);
    if m == 0 || is_zero(&q.y) {
        res.status = if m == 0 { 3 } else { 1 }; // y = 0: Q has order 2
        return res;
    }
    if k > m {
        k = m;
    }
    // ------------------------------------------------ baby steps j·Q, j = 1..m
    let mut table = Table::new(m);
    let mut pts: Vec<Aff<N>> = Vec::with_capacity(2 * k);
    pts.push(q);
    for l in 1..k {
        let nx = c.aff_add(&pts[l - 1], &q);
        pts.push(nx);
    }
    let kq = c.smul(&small::<N>(k as u64), &q);
    let mut dx = vec![[0u32; N]; 2 * k];
    let mut pre = vec![[0u32; N]; 2 * k];
    let sel0 = vec![0u8; k];
    let mut base = 0usize; // j of lane l is base + l + 1
    loop {
        for l in 0..k {
            let j = base + l + 1;
            if j > m {
                break;
            }
            if pts[l].inf {
                res.status = 1; // ord(Q) <= m < N: the order is composite
                res.ops += j as u64;
                return res;
            }
            table.insert(pts[l].x[0], j as u32);
        }
        base += k;
        res.ops += k as u64;
        if base >= m {
            break;
        }
        batch_add(&c, &mut pts[..k], &[kq], &sel0, &mut dx[..k], &mut pre[..k]);
    }
    // ------------------------------------------------ giant steps
    let sq = c.smul(&sv, &q);
    let r = c.smul(&e1, &q);
    let ksq = c.smul(&small::<N>(k as u64), &sq);
    let nsq = neg(&c, &sq);
    // lanes 0..k: up (R − i·S·Q, i = l + round·k); lanes k..2k: down (R + i·S·Q)
    pts.clear();
    let mut u = r;
    let mut d = r;
    for l in 0..k {
        if l > 0 {
            u = c.aff_add(&u, &nsq);
            d = c.aff_add(&d, &sq);
        }
        pts.push(u);
        pts.push(d);
    }
    // reorder to [up..., down...]
    let mut lanes: Vec<Aff<N>> = Vec::with_capacity(2 * k);
    for l in 0..k {
        lanes.push(pts[2 * l]);
    }
    for l in 0..k {
        lanes.push(pts[2 * l + 1]);
    }
    let add = [neg(&c, &ksq), ksq];
    let mut sel = vec![0u8; 2 * k];
    for l in k..2 * k {
        sel[l] = 1;
    }
    let mut round: u64 = 0;
    loop {
        let i0 = round * k as u64;
        if i0 > imax {
            break;
        }
        for h in 0..2 * k {
            let down = h >= k;
            let i = i0 + (h % k) as u64;
            if i > imax || (down && i == 0) {
                continue;
            }
            let pt = &lanes[h];
            let mut hit: Option<(u32, u32)> = None;
            if pt.inf {
                hit = Some((0, 0));
            } else {
                let key = pt.x[0];
                let mut s = table.slot(key);
                while table.vals[s] != 0 {
                    if table.keys[s] == key {
                        let j = table.vals[s];
                        let jq = c.smul(&small::<N>(j as u64), &q);
                        if !jq.inf && jq.x == pt.x {
                            hit = Some((j, (jq.y != pt.y) as u32));
                            break;
                        }
                    }
                    s = (s + 1) & table.mask;
                }
            }
            if let Some((jabs, jneg)) = hit {
                res.status = 0;
                res.sign_neg = down as u32;
                res.i = i;
                res.jabs = jabs;
                res.jneg = jneg;
                return res;
            }
        }
        res.ops += 2 * k as u64;
        batch_add(&c, &mut lanes, &add, &sel, &mut dx, &mut pre);
        round += 1;
    }
    res.status = 2;
    res
}
