import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const walk = (dir: string, files: string[] = []) => {
  if (!fs.existsSync(dir)) return files;
  fs.readdirSync(dir).forEach(f => {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, files);
    else if (f.endsWith('.png')) files.push(p);
  });
  return files;
};

const apiMiddleware = (req: any, res: any, next: any) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) return next();

  const projectRoot = path.resolve(__dirname, '..');
  const assetsDir = path.join(projectRoot, 'assets');
  const nobgDir = path.join(assetsDir, 'nobg');
  const levelsDir = path.join(assetsDir, 'levels');

  if (pathname === '/api/builder/catalog' && req.method === 'GET') {
    const categories = ["car_service", "gaming_room", "breakfast", "retro_tech", "fast_food", "kids_room", "bar", "bathroom", "toy_store", "musical_instruments", "shopping_mall", "office", "kitchen"];
    const allPngs = walk(assetsDir);
    const assetMap: Record<string, any> = {};
    
    allPngs.forEach(absPath => {
      const relPath = path.relative(projectRoot, absPath);
      const filename = path.basename(relPath, '.png');
      const cat = categories.find(c => filename.startsWith(c + '_'));
      if (!cat) return;
      const materials = ['metal', 'plastic', 'glass', 'wood', 'rubber', 'food', 'flesh'];
      const matMatch = materials.find(m => filename.endsWith('_' + m));
      const baseId = matMatch ? filename.slice(0, -(matMatch.length + 1)) : filename;
      if (!assetMap[baseId]) assetMap[baseId] = { id: baseId, cat, raw: null, nobg: null, maps: [] };
      if (relPath.includes('/raw/')) assetMap[baseId].raw = relPath;
      else if (relPath.includes('/nobg/')) assetMap[baseId].nobg = relPath;
      else if (relPath.includes('/seg/')) assetMap[baseId].maps.push({ path: relPath, mat: matMatch });
    });

    const catalog: Record<string, any[]> = {};
    categories.forEach(c => catalog[c] = []);
    Object.values(assetMap).forEach(asset => {
      if (catalog[asset.cat]) catalog[asset.cat].push(asset);
    });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(catalog));
    return;
  }

  if (pathname === '/api/builder/asset' && req.method === 'DELETE') {
    const id = url.searchParams.get('id');
    if (!id) { res.statusCode = 400; res.end(); return; }
    const subdirs = ['raw', 'nobg', 'dsc', 'parts', 'seg', 'trimesh'];
    subdirs.forEach(dir => {
      const dirPath = path.join(assetsDir, dir);
      if (!fs.existsSync(dirPath)) return;
      fs.readdirSync(dirPath).forEach(f => {
        if (f.startsWith(id)) fs.unlinkSync(path.join(dirPath, f));
      });
    });
    res.statusCode = 200; res.end('Deleted');
    return;
  }

  if (pathname === '/api/builder/file' && req.method === 'GET') {
    const filePath = url.searchParams.get('path');
    if (!filePath || filePath.includes('..')) { res.statusCode = 403; res.end(); return; }
    const fullPath = path.resolve(projectRoot, filePath);
    if (fs.existsSync(fullPath)) {
      res.setHeader('Content-Type', 'image/png');
      res.end(fs.readFileSync(fullPath));
    } else { res.statusCode = 404; res.end(); }
    return;
  }

  if (pathname === '/api/assets' && req.method === 'GET') {
    const files = fs.readdirSync(nobgDir).map(f => f.replace('.png', ''));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(files));
    return;
  }

  if (pathname === '/api/assets/trimap' && req.method === 'GET') {
    const name = url.searchParams.get('name');
    const filePath = path.join(nobgDir, `${name}.json`);
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/json');
      res.end(fs.readFileSync(filePath));
    } else { res.statusCode = 404; res.end(); }
    return;
  }

  if (pathname === '/api/assets/image' && req.method === 'GET') {
    const name = url.searchParams.get('name');
    let filePath = path.join(nobgDir, `${name}.png`);
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'image/png');
      res.end(fs.readFileSync(filePath));
    } else { res.statusCode = 404; res.end(); }
    return;
  }

  if (pathname === '/api/levels') {
    if (req.method === 'GET') {
      const name = url.searchParams.get('name');
      if (name) {
        const filePath = path.join(levelsDir, name.endsWith('.json') ? name : `${name}.json`);
        if (fs.existsSync(filePath)) {
          res.setHeader('Content-Type', 'application/json');
          res.end(fs.readFileSync(filePath));
          return;
        }
      } else {
        const files = fs.existsSync(levelsDir) ? fs.readdirSync(levelsDir).filter(f => f.endsWith('.json')).map(f => f.replace('.json', '')) : [];
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(files));
        return;
      }
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: any) => { body += chunk; });
      req.on('end', () => {
        const { name, data } = JSON.parse(body);
        const filePath = path.join(levelsDir, name.endsWith('.json') ? name : `${name}.json`);
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
        res.statusCode = 200; res.end('Saved');
      });
      return;
    }
  }

  res.statusCode = 404; res.end();
};

export const apiPlugin = { name: 'api-plugin', apply: 'serve', configureServer(server: any) { server.middlewares.use(apiMiddleware); } };