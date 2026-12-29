"""Plan deletion from Python syntax, without executing or writing user code."""
import ast,copy,json,re,sys
from pathlib import Path

def plan(source,target,scene_name=None,project=None):
 tree=ast.parse(source)
 classes=[n for n in tree.body if isinstance(n,ast.ClassDef) and (not scene_name or n.name==scene_name)]
 candidates=[n for cls in classes for n in cls.body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name=='construct']
 def scope_nodes(node):
  yield node
  if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef,ast.Lambda)):return
  for child in ast.iter_child_nodes(node):yield from scope_nodes(child)
 def body_nodes(fn):
  for statement in fn.body:yield from scope_nodes(statement)
 fn=next((n for n in candidates if any(isinstance(x,ast.Name) and isinstance(x.ctx,ast.Store) and x.id==target for x in body_nodes(n))),None)
 if fn is None: raise ValueError('当前场景中没有找到该对象的定义')
 targets={target}; ggb={}; constructors={}; extra_edges={}; groups={}
 def reads(n):
  class Loads(ast.NodeVisitor):
   def __init__(self):self.names=set();self.bound=set()
   def visit_Name(self,node):
    if isinstance(node.ctx,ast.Load) and node.id not in self.bound:self.names.add(node.id)
   def visit_Lambda(self,node):
    old=self.bound;self.bound=old|{a.arg for a in ast.walk(node.args) if isinstance(a,ast.arg)}
    self.visit(node.body);self.bound=old
   def visit_FunctionDef(self,node):
    # Only free variables of a helper depend on the enclosing scene. Its
    # parameters and locals may legitimately reuse an object's name.
    old=self.bound
    local={a.arg for a in ast.walk(node.args) if isinstance(a,ast.arg)}
    local.update(x.id for x in body_nodes(node) if isinstance(x,ast.Name) and isinstance(x.ctx,ast.Store))
    self.bound=old|local
    for statement in node.body:self.visit(statement)
    self.bound=old
   visit_AsyncFunctionDef=visit_FunctionDef
   def visit_ListComp(self,node):
    old=self.bound;self.bound=set(old)
    for generator in node.generators:
     self.visit(generator.iter);self.bound.update(x.id for x in ast.walk(generator.target) if isinstance(x,ast.Name))
     for condition in generator.ifs:self.visit(condition)
    if hasattr(node,'elt'):self.visit(node.elt)
    else:self.visit(node.key);self.visit(node.value)
    self.bound=old
   visit_SetComp=visit_ListComp
   visit_DictComp=visit_ListComp
   visit_GeneratorExp=visit_ListComp
  visitor=Loads();visitor.visit(n);return visitor.names
 def stores(n): return {x.id for x in ast.walk(n) if isinstance(x,ast.Name) and isinstance(x.ctx,ast.Store)}
 def refs(n): return bool(reads(n)&targets)
 for n in body_nodes(fn):
  if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and isinstance(n.value,ast.Call):
   name=n.targets[0].id;call=n.value
   if isinstance(call.func,ast.Name) and call.func.id=='load_ggb' and len(call.args)>1:
    if project:
     file=(Path(project)/ast.literal_eval(call.args[1])).resolve()
     if not file.is_relative_to(Path(project).resolve()):raise ValueError('导入文件路径超出项目')
     constructors[name]=json.loads(file.read_text(encoding='utf-8'))
   if isinstance(call.func,ast.Name) and call.func.id=='GGBObject' and len(call.args)>1 and isinstance(call.args[0],ast.Name):
    ggb[name]=(call.args[0].id,ast.literal_eval(call.args[1]))
 for n in body_nodes(fn):
  if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and isinstance(n.value,ast.Attribute) and isinstance(n.value.value,ast.Name) and n.value.attr=='group' and n.value.value.id in constructors:groups[n.targets[0].id]=n.value.value.id
 for owner,data in constructors.items():
  aliases={label:name for name,(construction,label) in ggb.items() if construction==owner}
  for command in data.get('commands',[]):
   for label in command.get('outputs',[]):
    if label in aliases:extra_edges.setdefault(aliases[label],set()).update(aliases[x] for value in command.get('inputs',[]) for x in re.findall(r'[^\W\d]\w*',str(value)) if x in aliases)
  for expression in data.get('expressions',[]):
   if expression.get('label') in aliases:extra_edges.setdefault(aliases[expression['label']],set()).update(aliases[x] for x in re.findall(r'[^\W\d]\w*',expression.get('exp','')) if x in aliases and x!=expression['label'])
 # Generated ownership metadata is part of the dependency graph.
 for name,tail in re.findall(r'# studio-annotation:id=(\w+)([^\n]*)',source):
  if name in groups:continue
  parent=re.search(r'\bparent=(\w+)',tail)
  if parent and parent[1]!='none':extra_edges.setdefault(name,set()).add(parent[1])
  points=re.search(r'\bpoints=([^\s]+)',tail)
  if points:extra_edges.setdefault(name,set()).update(points[1].split(','))
 changed=True
 while changed:
  before=set(targets)
  for group,owner in groups.items():
   if group in targets:targets.add(owner)
  for n in body_nodes(fn):
   if isinstance(n,(ast.Assign,ast.AnnAssign,ast.NamedExpr)) and getattr(n,'value',None) is not None and refs(n.value):
    for lhs in n.targets if isinstance(n,ast.Assign) else [n.target]:targets.update(stores(lhs))
   if isinstance(n,(ast.For,ast.AsyncFor)) and refs(n.iter):targets.update(stores(n))
   if isinstance(n,(ast.If,ast.While)) and refs(n.test):targets.update(stores(n))
   if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n is not fn and refs(n):targets.add(n.name)
   if isinstance(n,ast.Expr) and isinstance(n.value,ast.Call):
    c=n.value
    if isinstance(c.func,ast.Attribute) and isinstance(c.func.value,ast.Name) and c.func.value.id!='self' and c.func.attr in {'add','add_updater','always','f_always'} and refs(c):targets.add(c.func.value.id)
  for name,deps in extra_edges.items():
   if deps&targets:targets.add(name)
  for owned in list(targets):
   if not owned.startswith('annotation_'):continue
   for n in body_nodes(fn):
    name = n.id if isinstance(n,ast.Name) and isinstance(n.ctx,ast.Store) else n.name if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) else ''
    if name.startswith('studio_'+owned+'_') or name.startswith(owned+'_'):targets.add(name)
  changed=before!=targets
 class Prune(ast.NodeTransformer):
  def visit_Expr(self,node):
   if not refs(node):return node
   call=node.value
   if isinstance(call,ast.Call) and isinstance(call.func,ast.Attribute) and isinstance(call.func.value,ast.Name) and call.func.value.id=='self' and call.func.attr in {'play','add','remove','add_fixed_in_frame_mobjects','add_fixed_orientation_mobjects'}:
    call.args=[a for a in call.args if not refs(a)]
    call.keywords=[k for k in call.keywords if not refs(k.value)]
    return node if call.args else None
   return None
  def visit_Assign(self,node):return None if stores(node)&targets or refs(node) else node
  def visit_AnnAssign(self,node):return None if stores(node)&targets or refs(node) else node
  def visit_AugAssign(self,node):return None if stores(node)&targets or refs(node) else node
  def visit_For(self,node):
   if refs(node.iter) or stores(node.target)&targets:return None
   self.generic_visit(node);node.body=node.body or [ast.Pass()];return node
  def visit_If(self,node):
   if refs(node.test):return None
   self.generic_visit(node);node.body=node.body or [ast.Pass()];return node
  def visit_While(self,node):return self.visit_If(node)
  def visit_FunctionDef(self,node):return None if node.name in targets else node
  def visit_Return(self,node):return None if refs(node) else node
 transformer=Prune();lines=source.splitlines(keepends=True);patches=[];survivors=0
 for statement in fn.body:
  changed_node=transformer.visit(copy.deepcopy(statement))
  if changed_node is not None:survivors+=1
  if changed_node is not None and ast.dump(statement)==ast.dump(changed_node):continue
  replacement='' if changed_node is None else '\n'.join(' '*statement.col_offset+x for x in ast.unparse(ast.fix_missing_locations(changed_node)).splitlines())+'\n'
  patches.append((statement.lineno-1,statement.end_lineno,replacement))
 if not survivors and patches:
  start,end,_=patches[-1];patches[-1]=(start,end,' '*fn.body[0].col_offset+'pass\n')
 for start,end,replacement in reversed(patches):lines[start:end]=[replacement]
 result=''.join(lines)
 pattern=re.compile(r'(?<!\w)(?:'+ '|'.join(re.escape(x) for x in targets)+r')(?!\w)')
 # Only touch metadata in the selected scene; other scenes may reuse names.
 current=ast.parse(result)
 current_fn=next(n for cls in current.body if isinstance(cls,ast.ClassDef) and cls.name in [c.name for c in classes] for n in cls.body if isinstance(n,ast.FunctionDef) and n.name=='construct')
 result_lines=result.splitlines(keepends=True)
 scope_end=len(result_lines)
 for i,line in enumerate(result_lines[current_fn.lineno:],current_fn.lineno):
  if line.strip() and not line.lstrip().startswith('#') and len(line)-len(line.lstrip())<=current_fn.col_offset:
   scope_end=i;break
 output=[]
 for index,line in enumerate(result_lines,1):
  if current_fn.lineno <= index <= scope_end and line.lstrip().startswith('# studio-') and pattern.search(line):
   container=re.search(r'# studio-annotation:id=(\w+)',line)
   if container and container[1] in groups and container[1] not in targets:
    line=re.sub(r'points=([^\s]+)',lambda m:'points='+','.join(x for x in m[1].split(',') if x not in targets),line)
   else:continue
  output.append(line)
 result=''.join(output)
 # Imported geometry is retained only for surviving aliases, so removed nodes
 # cannot remain hidden inside the runtime's construction group.
 for owner in constructors:
  if owner not in targets and any(name in targets for name,(construction,label) in ggb.items() if construction==owner):
   keep=[label for name,(construction,label) in ggb.items() if construction==owner and name not in targets]
   result=re.sub(r'^([ \t]*)'+re.escape(owner)+r'\.keep_objects\([^\n]*\)\s*\n','',result,flags=re.M)
   result=re.sub(r'^([ \t]*)('+re.escape(owner)+r'\s*=\s*load_ggb\([^\n]+\))',lambda m:m[0]+'\n'+m[1]+owner+'.keep_objects('+repr(keep)+')',result,flags=re.M)
 # A method containing only the removed object must remain valid Python.
 checked=ast.parse(result)
 selected=next(n for cls in checked.body if isinstance(cls,ast.ClassDef) and cls.name in [c.name for c in classes] for n in cls.body if isinstance(n,ast.FunctionDef) and n.name=='construct')
 remaining=reads(selected)&targets
 if remaining:raise ValueError('无法安全清理这些引用：'+', '.join(sorted(remaining)))
 return {'ok':True,'source':result,'targets':sorted(targets),'dependents':sorted(targets-{target})}

if __name__=='__main__':
 try:
  request=json.loads(sys.stdin.buffer.read().decode("utf-8"))
  print(json.dumps(plan(request['source'],request['target'],request.get('scene'),request.get('project')),ensure_ascii=True))
 except Exception as error:print(json.dumps({'ok':False,'message':str(error)},ensure_ascii=True))
