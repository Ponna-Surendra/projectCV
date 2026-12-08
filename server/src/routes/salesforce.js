import { Router } from 'express';
import {
  PAGE_SIZE,
  SUPPORTED_OBJECTS,
  SalesforceApiError,
  assertSupportedObject,
  mapDescribeFields,
  sanitizeRecordPayload,
  sfRequest,
  validateSelectedFields,
} from '../salesforceClient.js';

const router = Router();

function requireAuth(req, res, next) {
  if (!req.session?.sf?.accessToken) {
    return res.status(401).json({ error: 'Authentication required. Please log in to Salesforce.' });
  }
  next();
}

router.use(requireAuth);

const describeCache = new Map();

async function getDescribeCached(req, objectName) {
  const cacheKey = `${req.session.sf.instanceUrl}:${objectName}`;
  const cached = describeCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached.data;
  }
  const rawDescribe = await sfRequest(req, `/sobjects/${objectName}/describe`);
  const mapped = mapDescribeFields(rawDescribe, objectName);
  describeCache.set(cacheKey, {
    fetchedAt: Date.now(),
    data: mapped,
  });
  return mapped;
}

router.get('/objects', (req, res) => {
  res.json({ objects: SUPPORTED_OBJECTS });
});

router.get('/objects/:objectName/describe', async (req, res, next) => {
  try {
    const { objectName } = req.params;
    assertSupportedObject(objectName);
    const described = await getDescribeCached(req, objectName);
    res.json(described);
  } catch (err) {
    next(err);
  }
});

router.get('/objects/:objectName/records', async (req, res, next) => {
  try {
    const { objectName } = req.params;
    assertSupportedObject(objectName);

    const described = await getDescribeCached(req, objectName);
    const requestedFields = req.query.fields ? String(req.query.fields).split(',') : [];
    const selectedFields = validateSelectedFields(requestedFields, described.fields, objectName);

    const offset = Math.max(0, parseInt(req.query.offset || '0', 10) || 0);
    const cursorCreatedDate = req.query.cursorCreatedDate ? String(req.query.cursorCreatedDate) : null;
    const cursorId = req.query.cursorId ? String(req.query.cursorId) : null;

    // Ensure Id and CreatedDate (for keyset cursor fallback beyond SOQL OFFSET 2000 limit) are queried
    const queryFieldSet = new Set(['Id', ...selectedFields]);
    const hasCreatedDateSelected = queryFieldSet.has('CreatedDate');
    queryFieldSet.add('CreatedDate');
    const selectClause = Array.from(queryFieldSet).join(', ');

    const isValidIsoDate =
      cursorCreatedDate &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{4}|Z)$/.test(cursorCreatedDate);
    const isValidId = cursorId && /^[a-zA-Z0-9]{15,18}$/.test(cursorId);

    let soql;
    if (offset > 2000 && isValidIsoDate && isValidId) {
      soql = `SELECT ${selectClause} FROM ${objectName} WHERE CreatedDate < ${cursorCreatedDate} OR (CreatedDate = ${cursorCreatedDate} AND Id < '${cursorId}') ORDER BY CreatedDate DESC, Id DESC LIMIT ${PAGE_SIZE + 1}`;
    } else {
      soql = `SELECT ${selectClause} FROM ${objectName} ORDER BY CreatedDate DESC, Id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`;
    }

    const encodedQuery = encodeURIComponent(soql);
    const queryResult = await sfRequest(req, `/query?q=${encodedQuery}`);
    const rawRecords = Array.isArray(queryResult?.records) ? queryResult.records : [];

    const hasMore = rawRecords.length > PAGE_SIZE;
    const pageRecords = rawRecords.slice(0, PAGE_SIZE).map((rec) => {
      const cleaned = { Id: rec.Id };
      for (const fieldName of selectedFields) {
        cleaned[fieldName] = rec[fieldName] ?? null;
      }
      if (hasCreatedDateSelected) {
        cleaned.CreatedDate = rec.CreatedDate;
      }
      return cleaned;
    });

    const lastRaw = rawRecords[PAGE_SIZE - 1];
    const nextCursor =
      hasMore && lastRaw
        ? { createdDate: lastRaw.CreatedDate, id: lastRaw.Id }
        : null;

    let totalCount = null;
    if (offset === 0) {
      const countRes = await sfRequest(req, `/query?q=${encodeURIComponent(`SELECT COUNT() FROM ${objectName}`)}`);
      totalCount = typeof countRes?.totalSize === 'number' ? countRes.totalSize : null;
    }

    res.json({
      objectName,
      fields: selectedFields,
      records: pageRecords,
      pageSize: PAGE_SIZE,
      offset,
      nextOffset: offset + pageRecords.length,
      hasMore,
      nextCursor,
      totalCount,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/objects/:objectName/records/:id', async (req, res, next) => {
  try {
    const { objectName, id } = req.params;
    assertSupportedObject(objectName);
    if (!/^[a-zA-Z0-9]{15,18}$/.test(id)) {
      throw new SalesforceApiError('Invalid Salesforce record Id', 400);
    }

    const record = await sfRequest(req, `/sobjects/${objectName}/${id}`);
    res.json({ record });
  } catch (err) {
    next(err);
  }
});

router.post('/objects/:objectName/records', async (req, res, next) => {
  try {
    const { objectName } = req.params;
    assertSupportedObject(objectName);

    const described = await getDescribeCached(req, objectName);
    const payload = sanitizeRecordPayload(req.body, described.fields, 'create');

    const created = await sfRequest(req, `/sobjects/${objectName}`, {
      method: 'POST',
      body: payload,
    });

    const fullRecord = created?.id
      ? await sfRequest(req, `/sobjects/${objectName}/${created.id}`)
      : created;

    res.status(201).json({
      id: created?.id,
      record: fullRecord,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/objects/:objectName/records/:id', async (req, res, next) => {
  try {
    const { objectName, id } = req.params;
    assertSupportedObject(objectName);
    if (!/^[a-zA-Z0-9]{15,18}$/.test(id)) {
      throw new SalesforceApiError('Invalid Salesforce record Id', 400);
    }

    const described = await getDescribeCached(req, objectName);
    const payload = sanitizeRecordPayload(req.body, described.fields, 'update');

    await sfRequest(req, `/sobjects/${objectName}/${id}`, {
      method: 'PATCH',
      body: payload,
    });

    const updatedRecord = await sfRequest(req, `/sobjects/${objectName}/${id}`);
    res.json({ record: updatedRecord });
  } catch (err) {
    next(err);
  }
});

router.delete('/objects/:objectName/records/:id', async (req, res, next) => {
  try {
    const { objectName, id } = req.params;
    assertSupportedObject(objectName);
    if (!/^[a-zA-Z0-9]{15,18}$/.test(id)) {
      throw new SalesforceApiError('Invalid Salesforce record Id', 400);
    }

    await sfRequest(req, `/sobjects/${objectName}/${id}`, {
      method: 'DELETE',
    });

    res.json({ deleted: true, id });
  } catch (err) {
    next(err);
  }
});

export default router;
