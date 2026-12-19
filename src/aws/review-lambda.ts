import { createReviewApp } from '../http/review-app.ts';
import { awsDeps } from './env.ts';
import { lambdaHandler } from './lambda-adapter.ts';

// Built once per execution environment, reused across warm invocations.
const env = awsDeps();
const app = createReviewApp({ facts: env.facts() }, env.ownerTokens());

export const handler = lambdaHandler(app);
