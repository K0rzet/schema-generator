import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parsePrismaSchema } from '../src/utils/prismaParser.ts';

const sample = readFileSync(new URL('../examples/editorial.prisma', import.meta.url), 'utf8');

test('editorial example has three models and renders distinct FK cardinalities', () => {
  const { models, relations } = parsePrismaSchema(sample);
  assert.deepEqual(models.map(({ name }) => name), ['Author', 'Category', 'Post']);
  assert.equal(relations.length, 2);
  assert.deepEqual(
    relations.map(({ fromModel, fromField, toModel, toField, toEnd }) =>
      [fromModel, fromField, toModel, toField, toEnd]),
    [
      ['Post', 'authorId', 'Author', 'id', 'exactly-one'],
      ['Post', 'categoryId', 'Category', 'id', 'zero-or-one'],
    ],
  );
});

test('making category mandatory updates the target cardinality', () => {
  const required = sample.replace('categoryId Int?', 'categoryId Int').replace('category   Category?', 'category   Category');
  const relation = parsePrismaSchema(required).relations.find(({ fromField }) => fromField === 'categoryId');
  assert.equal(relation?.toEnd, 'exactly-one');
});
