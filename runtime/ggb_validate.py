"""Render a GGB conversion before the importer can change a user's scene."""
import embedded_macos
import json,sys,traceback
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
try:
 from manimlib import Scene
 from ggb_runtime import load_ggb,_attrs
 import numpy as np
 manifest=Path(sys.argv[1]).resolve()
 scene=Scene(window=None,camera_config={'resolution':(480,270),'fps':6},file_writer_config={'write_to_movie':False})
 c=load_ggb(scene,manifest)
 for label,element in c.elements.items():
  kind=element['type']
  if kind not in {'numeric','boolean'} and not _attrs(element.get('raw') or {},'slider') and c._geometry(label) is None:
   raise ValueError(f'{label}: no geometry adapter for {kind}')
  if kind in {'point','point3d'}:
   saved=c._coords(element)
   if np.all(np.isfinite(saved)) and not np.all(np.isfinite(c.objects[label].get_center())):
    raise ValueError(f'{label}: finite source point became undefined')
 scene.add(c.group)
 scene.update_frame(dt=0,force_draw=True)
 scene.camera.get_image().save(manifest.with_name('converted-preview.png'))
 print('GGB_VALIDATION:'+json.dumps({'ok':True,'objects':len(c.objects)},ensure_ascii=True))
except Exception as error:
 print('GGB_VALIDATION:'+json.dumps({'ok':False,'error':str(error),'details':traceback.format_exc(limit=4)},ensure_ascii=True))
 sys.exit(1)