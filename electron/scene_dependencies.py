"""Record local scene inputs without changing or interpreting scene code."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import threading

EXCLUDED={'.history','.git','__pycache__','.studio-preview','.studio-workbench','.studio-exports'}

class Dependencies:
    def __init__(self, root):
        self.root=Path(root).resolve()
        self.inputs={}
        self.writes=set()
        self.local=threading.local()
        self.valid=True
        self.directories={}

    def relative(self, filename):
        if not isinstance(filename,(str,bytes,os.PathLike)):
            return None
        lexical=Path(os.path.abspath(os.fsdecode(filename)))
        path=lexical.resolve()
        if lexical.is_relative_to(self.root) and path!=lexical:
            self.valid=False  # A retargeted project link needs the full fingerprint.
        if path.suffix=='.pyc':
            try:path=Path(importlib.util.source_from_cache(str(path)))
            except ValueError:pass
        try:relative=path.relative_to(self.root)
        except ValueError:return None
        if any(part in EXCLUDED for part in relative.parts):return None
        if relative.parts and relative.parts[0]=='.studio':
            if relative.as_posix() not in ('.studio/object-keyframes.json','.studio/base-transforms.json') and not (len(relative.parts)>1 and relative.parts[1] in ('assets','ggb')):
                return None
        return relative.as_posix()

    def signature(self, relative):
        path=self.root/relative
        try:
            stat=path.stat()
            if path.is_dir():return {'directory':True}
            if stat.st_size<=4*1024*1024:
                return {'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
            return {'size':stat.st_size,'mtime':stat.st_mtime_ns//1000000}
        except OSError:
            return {'missing':True}

    def audit(self,event,args):
        if event not in ('open','os.listdir','os.scandir') or getattr(self.local,'busy',False):return
        self.local.busy=True
        try:
            relative=self.relative(args[0])
            if relative is None:return
            if event!='open':
                if relative not in self.directories:
                    if len(self.directories)>=5000:self.valid=False
                    else:self.directories[relative]=self.directory(relative)
                return
            mode=args[1] or ''
            flags=args[2] if len(args)>2 and isinstance(args[2],int) else 0
            write=any(char in mode for char in 'wax+') or bool(flags&(os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND))
            read=not write or 'r' in mode or '+' in mode or 'a' in mode or bool(flags&(os.O_RDWR|os.O_APPEND))
            if write:self.writes.add(relative)
            if read and relative not in self.inputs:
                if len(self.inputs)>=5000:self.valid=False
                else:self.inputs[relative]=self.signature(relative)
        except Exception:self.valid=False
        finally:self.local.busy=False

    def directory(self,relative):
        try:
            with os.scandir(self.root/relative) as entries:
                return sorted((entry.name for entry in entries),key=lambda s:s.encode('utf8'))
        except OSError:return None

    def probe(self,filename):
        if getattr(self.local,'busy',False):return
        self.local.busy=True
        try:
            relative=self.relative(filename)
            if relative is not None and relative not in self.inputs:
                if len(self.inputs)>=5000:self.valid=False
                else:self.inputs[relative]=self.signature(relative)
        except Exception:self.valid=False
        finally:self.local.busy=False

    def save(self, filename):
        self.local.busy=True
        try:
            outputs=sorted(self.writes-self.inputs.keys(),key=lambda s:s.encode('utf8'))
            changed_dirs=[p for p,names in self.directories.items() if self.directory(p)!=names]
            valid=self.valid and not changed_dirs
            valid=valid and all(self.signature(p)==signature for p,signature in self.inputs.items())
            record={'version':3,'valid':valid,'inputs':self.inputs,'outputs':outputs,'directories':self.directories,
                    'changes':{'directories':changed_dirs,
                               'inputs':[p for p,s in self.inputs.items() if self.signature(p)!=s],'tracking':not self.valid}}
            target=Path(filename);target.parent.mkdir(parents=True,exist_ok=True)
            temporary=target.with_suffix(target.suffix+'.tmp')
            temporary.write_text(json.dumps(record,ensure_ascii=False,separators=(',',':')),encoding='utf8')
            os.replace(temporary,target)
        except Exception:pass
        finally:self.local.busy=False

def install(root):
    tracker=Dependencies(root)
    sys.addaudithook(tracker.audit)
    original=os.stat
    def stat(filename,*args,**kwargs):
        try:return original(filename,*args,**kwargs)
        finally:tracker.probe(filename)
    os.stat=stat
    return tracker
