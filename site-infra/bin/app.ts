#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { defineStacks } from '../lib/app';

const account = process.env.CDK_DEFAULT_ACCOUNT;
if (!account) throw new Error('No AWS account: sign in with aws login');

defineStacks(new App(), account);
