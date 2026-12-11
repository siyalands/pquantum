import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isAdminAddress } from './admin';
const deployer = JSON.parse(readFileSync(new URL('../generated/deployments/11155111.json', import.meta.url), 'utf8')).addresses.deployer;
describe('admin route visibility', () => {
    it('is hidden with no wallet', () => {
        expect(isAdminAddress(undefined, deployer)).toBe(false);
        expect(isAdminAddress(null, deployer)).toBe(false);
        expect(isAdminAddress('', deployer)).toBe(false);
    });
    it('is hidden for any other address', () => {
        expect(isAdminAddress('0x000000000000000000000000000000000000dEaD', deployer)).toBe(false);
        expect(isAdminAddress(deployer.slice(0, -1) + (deployer.endsWith('0') ? '1' : '0'), deployer)).toBe(false);
        expect(isAdminAddress(deployer + '00', deployer)).toBe(false);
        expect(isAdminAddress(deployer, undefined)).toBe(false);
    });
    it('is visible for the deployer, whatever the letter case', () => {
        expect(isAdminAddress(deployer, deployer)).toBe(true);
        expect(isAdminAddress(deployer.toLowerCase(), deployer)).toBe(true);
        expect(isAdminAddress('0x' + deployer.slice(2).toUpperCase(), deployer)).toBe(true);
    });
    it('the route is not linked from any page, nav or docs', () => {
        for (const f of ['../components/layout.tsx', '../pages/Docs.tsx', '../pages/Builders.tsx', '../pages/Home.tsx', '../pages/Token.tsx', '../prefetch.ts', '../router.tsx']) {
            expect([f, readFileSync(new URL(f, import.meta.url), 'utf8').includes('/admin')]).toEqual([f, false]);
        }
    });
});
