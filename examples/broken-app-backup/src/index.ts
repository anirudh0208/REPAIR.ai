/**
 * Broken App - Entry Point
 * 
 * ⚠️ THIS FILE IMPORTS FROM BROKEN UTILS!
 */

import { formatName, getGreeting, mergeObjects, calculateTotal } from './utils.js';

// These will compile but have runtime issues due to utils bugs
const name = formatName('John', 'Doe');
console.log(getGreeting(name));

const merged = mergeObjects({ a: 1 }, { b: 2 });
console.log('Merged:', merged);

// This works correctly
const total = calculateTotal([1, 2, 3, 4, 5]);
console.log('Total:', total);
