/**
 * Tests for broken-app utils
 * Note: These tests have intentional issues that REPAIR.ai could also fix
 */

import { formatName, mergeObjects, getGreeting } from '../src/utils';

describe('Utils', () => {
    test('formatName should return full name', () => {
        const result = formatName('John', 'Doe');
        expect(result).toBe('John Doe');
    });

    test('mergeObjects should merge two objects', () => {
        const result = mergeObjects({ a: 1 }, { b: 2 });
        expect(result).toEqual({ a: 1, b: 2 });
    });

    test('getGreeting should return greeting string', () => {
        const result = getGreeting('World');
        expect(result).toBe('Hello, World!');
    });
});
