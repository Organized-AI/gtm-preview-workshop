import {test} from 'node:test';import assert from 'node:assert/strict';import {decodeHit,safeEvent} from '../runtime/local/decoders.mjs';
for(const vendor of ['ga4','ads','floodlight','meta','tiktok','sgtm'])test(`fixture ${vendor}`,()=>assert.equal(decodeHit({url:`http://127.0.0.1/collect/${vendor}?en=probe&email=private&currency=USD`})[0].vendor,vendor));
test('GA4 batch POST, safe fields and errors',()=>{const hits=decodeHit({url:'https://www.google-analytics.com/g/collect?tid=G-TEST',postData:'en=purchase&ep.currency=USD&epn.value=9&email=private\nen=page_view',status:503});assert.equal(hits.length,2);assert.equal(hits[0].params.currency,'USD');assert.equal(hits[0].params.email,undefined);assert.equal(hits[0].status,503);});
test('vendor endpoints',()=>{for(const [url,vendor] of [['https://www.facebook.com/tr/?ev=Purchase','meta'],['https://analytics.tiktok.com/api/v2/pixel','tiktok'],['https://ad.doubleclick.net/activity;cat=sale;type=shop','floodlight'],['https://www.googleadservices.com/pagead/conversion/123?label=buy','ads']])assert.equal(decodeHit({url})[0].vendor,vendor);});
test('configured server origin and unrelated requests',()=>{assert.equal(decodeHit({url:'https://tags.example/g/collect?en=purchase',serverOrigin:'https://tags.example'})[0].vendor,'sgtm');assert.deepEqual(decodeHit({url:'https://example.com/'}),[]);});
test('data layer drops arbitrary personal fields',()=>assert.deepEqual(safeEvent({event:'view',email:'secret'}),{event:'view'}));
test('shared vendor table: first-party collect is a tagging server, Ads enhanced collect, Meta without trailing slash; tagging server still wins',()=>{
 for(const [url,vendor] of [['https://shop.example/g/collect?en=purchase','sgtm'],['https://www.google.com/ccm/collect?en=x','ads'],['https://www.facebook.com/tr?ev=Purchase','meta'],['https://1234.fls.doubleclick.net/activityi;cat=sale','floodlight']])assert.equal(decodeHit({url})[0].vendor,vendor);
 assert.equal(decodeHit({url:'https://tags.example/g/collect?en=purchase',serverOrigin:'https://tags.example'})[0].vendor,'sgtm');
});
test('a tagging server on the site\'s own domain is matched by path, not by the whole origin',()=>{
 const serverOrigin='https://shop.example/metrics/';
 assert.equal(decodeHit({url:'https://shop.example/metrics/g/collect?en=purchase',serverOrigin})[0].vendor,'sgtm');
 assert.deepEqual(decodeHit({url:'https://shop.example/assets/app.js',serverOrigin}),[]);
 assert.deepEqual(decodeHit({url:'https://shop.example/metricsother/x',serverOrigin}),[]);
 assert.equal(decodeHit({url:'https://tags.example/anything?en=x',serverOrigin:'https://tags.example'})[0].vendor,'sgtm');
});
