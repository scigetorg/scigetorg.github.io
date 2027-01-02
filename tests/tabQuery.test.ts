import assert from 'node:assert/strict';
import test from 'node:test';
import { findTabIndexForValue, tabValueForLabel } from '../src/lib/tabQuery.ts';

test('tabValueForLabel resolves exact and slugified mappings, auto-slugifies fallbacks, and ignores prototype keys', () => {
	const values = {
		'Docker (recommended)': 'docker',
		'tinyrange-no-admin-access': 'tinyrange',
	};

	assert.equal(tabValueForLabel('Docker (recommended)', values), 'docker');
	assert.equal(tabValueForLabel('  TinyRange (no admin access) ', values), 'tinyrange');
	assert.equal(tabValueForLabel('  macOS (Apple Silicon)  ', values), 'macos-apple-silicon');
	assert.equal(tabValueForLabel('toString', values), 'tostring');
	assert.equal(tabValueForLabel('constructor', values), 'constructor');
});

test('findTabIndexForValue matches mapped values and backwards-compatible raw slugs', () => {
	const labels = ['Docker (recommended)', 'Podman', 'TinyRange (no admin access)'];
	const values = {
		'Docker (recommended)': 'docker',
		Podman: 'podman',
		'TinyRange (no admin access)': 'tinyrange',
	};

	assert.equal(findTabIndexForValue(labels, 'docker', values), 0);
	assert.equal(findTabIndexForValue(labels, 'DOCKER', values), 0);
	assert.equal(findTabIndexForValue(labels, 'tinyrange', values), 2);
	assert.equal(findTabIndexForValue(labels, 'tinyrange-no-admin-access', values), 2);
	assert.equal(findTabIndexForValue(labels, 'unknown', values), -1);
	assert.equal(findTabIndexForValue(labels, '', values), -1);
});
