/**
 * Broken App - Utils
 * 
 * ⚠️ THIS FILE WORKS CORRECTLY ONCE PACKAGE TYPOS ARE FIXED!
 * 
 * The only bugs in this project are in package.json:
 * 1. "lodsh" should be "lodash"
 * 2. "expres" should be "express"
 * 3. "axois" should be "axios"
 * 
 * REPAIR.ai will fix these deterministically.
 */

import _ from 'lodash';  // Works after lodsh → lodash fix

// Good function - properly typed
export function formatName(firstName: string, lastName: string): string {
    const fullName = `${firstName} ${lastName}`;
    return fullName;
}

// Good function that uses lodash
export function mergeObjects(a: object, b: object): object {
    return _.merge(a, b);
}

// Good function - has return statement
export function getGreeting(name: string): string {
    const greeting = `Hello, ${name}!`;
    return greeting;
}

// Good function - properly typed
export function calculateTotal(items: number[]): number {
    return items.reduce((sum, item) => sum + item, 0);
}
