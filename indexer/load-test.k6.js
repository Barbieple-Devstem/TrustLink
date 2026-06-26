import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend, Counter, Gauge } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const latency = new Trend('latency');
const successCount = new Counter('success');
const activeConnections = new Gauge('active_connections');

// Configuration
const BASE_URL = __ENV.GRAPHQL_URL || 'http://localhost:4000';
const DURATION = __ENV.DURATION || '2m';
const VUS = parseInt(__ENV.VUS || '10');

// Test scenarios with representative queries
const queries = {
  attestationsList: `
    query {
      attestations(first: 20) {
        edges {
          node {
            id
            issuer
            subject
            claimType
            timestamp
            isRevoked
          }
          cursor
        }
        pageInfo {
          hasNextPage
          endCursor
        }
        totalCount
      }
    }
  `,
  
  attestationsByIssuer: `
    query {
      attestationsByIssuer(issuer: "GBRPYHIL2CI3WHZDTOOQFC6EB4CGQOFSNQB37OMG3DKSOJNDXC2NET35", first: 20) {
        edges {
          node {
            id
            subject
            claimType
            timestamp
          }
        }
        pageInfo {
          hasNextPage
        }
      }
    }
  `,
  
  issuerStats: `
    query {
      issuerStats(issuer: "GBRPYHIL2CI3WHZDTOOQFC6EB4CGQOFSNQB37OMG3DKSOJNDXC2NET35") {
        total
        active
        revoked
        claimTypes
      }
    }
  `,
  
  issuersList: `
    query {
      issuers(start: 0, limit: 50) {
        total
        items {
          address
          name
          tier
          registeredAt
        }
      }
    }
  `,
  
  multiSigProposals: `
    query {
      proposals(finalized: false) {
        id
        subject
        claimType
        threshold
        signatureCount
        expiresAt
      }
    }
  `,
  
  pendingRequests: `
    query {
      pendingRequests(issuer: "GBRPYHIL2CI3WHZDTOOQFC6EB4CGQOFSNQB37OMG3DKSOJNDXC2NET35") {
        id
        subject
        claimType
        requestedAt
        status
      }
    }
  `,
};

// Configuration
export const options = {
  stages: [
    { duration: '30s', target: VUS * 0.25 },     // Ramp-up to 25%
    { duration: '30s', target: VUS * 0.5 },      // Ramp-up to 50%
    { duration: '1m', target: VUS },             // Ramp-up to full load
    { duration: DURATION, target: VUS },         // Stay at peak
    { duration: '30s', target: VUS * 0.5 },      // Ramp-down to 50%
    { duration: '30s', target: 0 },              // Ramp-down to 0
  ],
  thresholds: {
    errors: ['rate<0.05'],               // 95% success
    latency: ['p(95)<1000', 'p(99)<2000'], // p95: <1s, p99: <2s
  },
};

// Utility to pick a random query
function getRandomQuery() {
  const queryNames = Object.keys(queries);
  const randomName = queryNames[Math.floor(Math.random() * queryNames.length)];
  return queries[randomName];
}

// Main test function
export default function () {
  activeConnections.add(1);
  
  const query = getRandomQuery();
  const payload = JSON.stringify({ query });
  
  const params = {
    headers: {
      'Content-Type': 'application/json',
    },
    tags: {
      name: 'GraphQL Query',
    },
  };
  
  const startTime = new Date();
  const response = http.post(`${BASE_URL}/graphql`, payload, params);
  const responseTime = new Date() - startTime;
  
  latency.add(responseTime);
  
  const success = check(response, {
    'status is 200': (r) => r.status === 200,
    'response has data': (r) => r.json('data') !== null,
    'no errors in response': (r) => {
      const body = r.json();
      return !body.errors || body.errors.length === 0;
    },
    'response time < 1s': (r) => responseTime < 1000,
  });
  
  if (success) {
    successCount.add(1);
  } else {
    errorRate.add(1);
  }
  
  activeConnections.add(-1);
  
  // Stagger requests to avoid thundering herd
  sleep(Math.random() * 0.5);
}

// Teardown: log summary
export function teardown(data) {
  console.log('Load test completed');
  console.log(`Total VUs: ${VUS}`);
  console.log(`Duration: ${DURATION}`);
}
