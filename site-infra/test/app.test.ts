import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { defineStacks } from '../lib/app';

// Synthetic account only: no AWS calls.
const synth = (domain: string | null = null) => {
  const { stack, cert } = defineStacks(new App(), '123456789012', domain);
  return { site: Template.fromStack(stack), cert };
};

test('with no domain, serves on cloudfront.net only and makes no certificate', () => {
  const { stack, cert } = defineStacks(new App(), '123456789012', null);
  assert.equal(cert, undefined);
  Template.fromStack(stack).hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({ Aliases: Match.absent() }),
  });
});

test('with a domain, serves it with a certificate', () => {
  const { site, cert } = synth('memory.example.com');
  assert.ok(cert);
  site.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({ Aliases: ['memory.example.com'] }),
  });
});

test("only this repo's production environment can deploy", () => {
  synth().site.hasResourceProperties('AWS::IAM::Role', {
    RoleName: 'github-deploy-personal-memory-site',
    AssumeRolePolicyDocument: {
      Statement: [
        Match.objectLike({
          Condition: {
            StringEquals: Match.objectLike({
              'token.actions.githubusercontent.com:sub':
                'repo:hamishburke@21288505/personal-memory-public@1502910177:environment:production',
            }),
          },
        }),
      ],
    },
  });
});

test('pages contain no inline executable code', () => {
  for (const page of ['index.html', '404.html']) {
    const html = readFileSync(new URL(`../../site/${page}`, `file://${__filename}`), 'utf8');
    const markup = html.replace(/<script type="application\/ld\+json">([^<]+)<\/script>/g, (_, json) => {
      JSON.parse(json);
      return '';
    });
    assert.doesNotMatch(markup, /\sstyle="|<style|\son\w+="|<script(?![^>]*\ssrc=)/, page);
  }
});

test('website logs stay under the report prefix and action requests can only go to this origin', () => {
  const { site } = synth();
  site.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      Logging: Match.objectLike({ Prefix: 'personal-memory-site/' }),
    }),
  });
  site.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
    ResponseHeadersPolicyConfig: Match.objectLike({
      SecurityHeadersConfig: Match.objectLike({
        ContentSecurityPolicy: Match.objectLike({
          ContentSecurityPolicy: Match.stringLikeRegexp("connect-src 'self';"),
        }),
      }),
    }),
  });
});

test('short docs links redirect permanently and preserve the query string', () => {
  const [fn] = Object.values(synth().site.findResources('AWS::CloudFront::Function'));
  const route = new Function(fn.Properties.FunctionCode + '\nreturn handler;')();
  const request = (uri: string) => route({ request: {
    uri, headers: { host: { value: 'example.org' } }, querystring: { ref: { value: 'guide' } },
  } });
  for (const path of ['/docs', '/docs/', '/docs/index']) {
    const response = request(path);
    assert.equal(response.statusCode, 301, path);
    assert.equal(response.headers.location.value, '/docs/index.html?ref=guide');
  }
  assert.equal(request('/docs/index.html').uri, '/docs/index.html');
  assert.equal(request('/').uri, '/index.html');
  assert.equal(request('/index.html').headers.location.value, '/?ref=guide');
});
