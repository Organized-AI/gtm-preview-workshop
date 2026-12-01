import {test} from 'node:test';import assert from 'node:assert/strict';
import {refusal} from '../hooks/no-publish.mjs';

const bash=command=>refusal({tool_name:'Bash',tool_input:{command}});
const api='https://tagmanager.googleapis.com/tagmanager/v2/accounts/1/containers/2';

test('publishing and version commands are refused',()=>{
 assert(bash(`curl -X POST ${api}/versions/3:publish`));
 assert(bash(`curl -X POST "${api}/workspaces/4:create_version"`));
 assert(bash(`curl -X POST ${api}/versions/3:set_latest`));
});

test('reading Tag Manager and the workshop commands are allowed',()=>{
 assert.equal(bash(`curl -X POST ${api}/workspaces/4:quick_preview`),null);
 assert.equal(bash(`curl ${api}/workspaces`),null);
 assert.equal(bash('npm run preview -- --canary canary-1 --site https://www.example.com/'),null);
 assert.equal(bash('echo "we never publish"'),null);
});

test('Tag Manager connector calls that publish are refused, others are not',()=>{
 assert(refusal({tool_name:'mcp__gtm__gtm_version',tool_input:{action:'publish'}}));
 assert(refusal({tool_name:'mcp__gtm__gtm_workspace',tool_input:{action:'createVersion'}}));
 assert(refusal({tool_name:'mcp__tag_manager__publish_version',tool_input:{}}));
 assert.equal(refusal({tool_name:'mcp__gtm__gtm_workspace',tool_input:{action:'quickPreview'}}),null);
 assert.equal(refusal({tool_name:'mcp__gtm__gtm_tag',tool_input:{action:'list'}}),null);
 assert.equal(refusal({tool_name:'mcp__blog__publish_post',tool_input:{}}),null);
});

test('other tools and unreadable calls are let through',()=>{
 assert.equal(refusal(),null);
 assert.equal(refusal({tool_name:'Read',tool_input:{file_path:'x'}}),null);
});
