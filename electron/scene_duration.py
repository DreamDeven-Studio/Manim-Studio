"""Read-only syntax analysis. Never import or execute the submitted scene."""
import ast, json, sys

def duration(source, scene, appearances=None):
 tree=ast.parse(source)
 cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name==scene)
 construct=next(n for n in cls.body if isinstance(n,ast.FunctionDef) and n.name=='construct')
 helpers={n.name:n for n in ast.walk(construct) if isinstance(n,ast.FunctionDef) and n is not construct}
 helpers.update({'self.'+n.name:n for n in cls.body if isinstance(n,ast.FunctionDef) and n is not construct})
 def helper_name(call):
  if isinstance(call.func,ast.Name):return call.func.id
  if isinstance(call.func,ast.Attribute) and isinstance(call.func.value,ast.Name) and call.func.value.id=='self':return 'self.'+call.func.attr
  return None
 groups={}
 for n in construct.body:
  if isinstance(n,ast.Assign) and isinstance(n.value,ast.Call) and isinstance(n.value.func,ast.Name) and n.value.func.id in ('VGroup','Group'):
   for target in n.targets:
    if isinstance(target,ast.Name):groups[target.id]=[a.id for a in n.value.args if isinstance(a,ast.Name)]
 def mark(args,time,seen=None):
  if appearances is None:return
  seen=set() if seen is None else seen
  for arg in args:
   for node in ast.walk(arg):
    if isinstance(node,ast.Name) and node.id not in seen:
     seen.add(node.id);appearances.setdefault(node.id,round(time,6))
     mark([ast.Name(id=x) for x in groups.get(node.id,[])],time,seen)
 timed=set()
 for _ in range(len(helpers)+1):
  for name,helper in helpers.items():
   if any(isinstance(x,ast.Call) and ((isinstance(x.func,ast.Attribute) and isinstance(x.func.value,ast.Name) and x.func.value.id=='self' and x.func.attr in ('play','wait')) or helper_name(x) in timed) for x in ast.walk(helper)):timed.add(name)
 direct={id(n.func) for n in ast.walk(construct) if isinstance(n,ast.Call)}
 for n in ast.walk(construct):
  name=n.id if isinstance(n,ast.Name) else 'self.'+n.attr if isinstance(n,ast.Attribute) and isinstance(n.value,ast.Name) and n.value.id=='self' else None
  if name in timed and id(n) not in direct:raise ValueError('indirect timed helper requires runtime metadata')
 def literal(n,env):
  if isinstance(n,ast.Name) and n.id in env:return env[n.id]
  if isinstance(n,ast.UnaryOp) and isinstance(n.op,(ast.USub,ast.UAdd)):
   return (-1 if isinstance(n.op,ast.USub) else 1)*literal(n.operand,env)
  if isinstance(n,ast.BinOp) and isinstance(n.op,(ast.Add,ast.Sub,ast.Mult,ast.Div)):
   a,b=literal(n.left,env),literal(n.right,env)
   if not isinstance(a,(int,float)) or not isinstance(b,(int,float)):raise ValueError('non numeric expression')
   return {ast.Add:lambda:a+b,ast.Sub:lambda:a-b,ast.Mult:lambda:a*b,ast.Div:lambda:a/b}[type(n.op)]()
  return ast.literal_eval(n)
 def number(n,env):
  value=literal(n,env)
  if isinstance(value,bool) or not isinstance(value,(int,float)) or not 0<=value<=86400:raise ValueError('dynamic duration')
  return value
 def block(nodes,stack,env,offset=0):
  total=0
  for n in nodes:
   if isinstance(n,(ast.FunctionDef,ast.ClassDef)):continue
   if isinstance(n,(ast.Expr,ast.Assign,ast.AnnAssign)) and isinstance(n.value,ast.Call):
    c=n.value
    if isinstance(c.func,ast.Attribute) and isinstance(c.func.value,ast.Name) and c.func.value.id=='self' and c.func.attr=='add':mark(c.args,offset+total)
    if isinstance(c.func,ast.Attribute) and isinstance(c.func.value,ast.Name) and c.func.value.id=='self' and c.func.attr in ('play','wait'):
     if c.func.attr=='wait':total+=number(c.args[0],env) if c.args else 1
     else:
      runtime=next((k.value for k in c.keywords if k.arg=='run_time'),None)
      if runtime is None:raise ValueError('animation duration requires runtime metadata')
      span=number(runtime,env)
      mark(c.args,offset+total+min(.5,span*.5))
      total+=span
    elif helper_name(c) in timed:
     name=helper_name(c)
     if name in stack:raise ValueError('recursive helper')
     helper=helpers[name]
     bound=dict(env)
     args=helper.args.posonlyargs+helper.args.args
     if name.startswith('self.'):args=args[1:]
     for arg,default in zip(args[-len(helper.args.defaults):],helper.args.defaults):
      try:bound[arg.arg]=literal(default,env)
      except (ValueError,TypeError):bound.pop(arg.arg,None)
     for arg,value in zip(args,c.args):
      try:bound[arg.arg]=literal(value,env)
      except (ValueError,TypeError):bound.pop(arg.arg,None)
     for arg,default in zip(helper.args.kwonlyargs,helper.args.kw_defaults):
      try:bound[arg.arg]=literal(default,env)
      except (ValueError,TypeError):bound.pop(arg.arg,None)
     for kw in c.keywords:
      if kw.arg is None:raise ValueError('dynamic helper arguments')
      try:bound[kw.arg]=literal(kw.value,env)
      except (ValueError,TypeError):bound.pop(kw.arg,None)
     span=block(helper.body,stack+(name,),bound,offset+total)
     if name in ('show','enter'):mark(c.args,offset+total+min(.5,span*.5))
     total+=span
   elif isinstance(n,ast.For):
    produces=any(isinstance(x,ast.Call) and ((isinstance(x.func,ast.Attribute) and x.func.attr in ('play','wait')) or helper_name(x) in timed) for x in ast.walk(n))
    if not produces:continue
    if any(isinstance(x,(ast.Break,ast.Continue)) for x in ast.walk(n)):raise ValueError('dynamic loop exit')
    it=n.iter
    if isinstance(it,ast.Call) and isinstance(it.func,ast.Name) and it.func.id in ('range','enumerate') and not it.keywords:
     values=[literal(a,env) for a in it.args]
     sequence=range(*values) if it.func.id=='range' else enumerate(*values)
    else:sequence=literal(it,env)
    for i,value in enumerate(sequence):
     if i>=10000:raise ValueError('loop too large')
     local=dict(env)
     if isinstance(n.target,ast.Name):local[n.target.id]=value
     elif isinstance(n.target,(ast.Tuple,ast.List)):
      for target,item in zip(n.target.elts,value):
       if not isinstance(target,ast.Name):raise ValueError('dynamic loop target')
       local[target.id]=item
     total+=block(n.body,stack,local,offset+total)
    total+=block(n.orelse,stack,env,offset+total)
   elif isinstance(n,(ast.For,ast.While,ast.If,ast.Try,ast.With)):
    # A branch/loop with no time-producing calls cannot affect the clock.
    if any(isinstance(x,ast.Call) and ((isinstance(x.func,ast.Attribute) and x.func.attr in ('play','wait')) or helper_name(x) in timed) for x in ast.walk(n)):
     raise ValueError('dynamic control flow requires runtime metadata')
  return total
 return round(block(construct.body,(),{}),6)

"""Static, non-executing inventory of construct-owned Manim objects."""
import ast, re

KINDS=set('Mobject VMobject VGroup Group Dot GlowDots DotCloud Dot3D Point Circle Arc Square Rectangle RoundedRectangle FullScreenRectangle Triangle Polygon Line DashedLine Arrow Arrow3D Vector Cube Prism Sphere Surface SurfaceMesh Cylinder Cone Torus Axes ThreeDAxes NumberPlane NumberLine FunctionGraph ParametricCurve ParametricSurface Text Tex TexText MathTex DecimalNumber Integer ImageMobject SVGMobject Brace'.split())

def object_inventory(source, scene):
 tree=ast.parse(source)
 cls=next(n for n in tree.body if isinstance(n,ast.ClassDef) and n.name==scene)
 construct=next(n for n in cls.body if isinstance(n,ast.FunctionDef) and n.name=='construct')
 funcs={n.name:n for n in tree.body if isinstance(n,ast.FunctionDef)}
 funcs.update({n.name:n for n in ast.walk(construct) if isinstance(n,ast.FunctionDef) and n is not construct})
 kinds=set(KINDS)
 for _ in range(3):
  for n in tree.body:
   if isinstance(n,ast.ClassDef) and any(isinstance(b,ast.Name) and b.id in kinds for b in n.bases):kinds.add(n.name)
 def infer(n,env,stack=()):
  if isinstance(n,ast.Name):return env.get(n.id)
  if isinstance(n,ast.IfExp):return infer(n.body,env,stack) or infer(n.orelse,env,stack)
  if isinstance(n,ast.Subscript) and infer(n.value,env,stack):return 'Mobject'
  if not isinstance(n,ast.Call):return None
  f=n.func
  if isinstance(f,ast.Attribute):
   base=infer(f.value,env,stack)
   if f.attr in ('get_graph','plot') and base:return 'FunctionGraph'
   if f.attr in ('get_axis_labels','get_number_labels','replicate') and base:return 'VGroup'
   if f.attr.startswith(('set_','match_','move_','shift','scale','rotate','stretch','fix_','unfix_','clear_','add_','copy','deepcopy','arrange','to_','next_to','align_')):return base
   return None
  if not isinstance(f,ast.Name):return None
  name=f.id
  if name in kinds:return name
  if name in ('cached_text','cached_tex'):return 'Text' if name=='cached_text' else 'Tex'
  if name not in funcs or name in stack or len(stack)>8:return None
  fn=funcs[name];local=dict(env)
  for arg,value in zip(fn.args.args,n.args):local[arg.arg]=infer(value,env,stack)
  result=[]
  def scan(nodes):
   for item in nodes:
    if isinstance(item,(ast.FunctionDef,ast.ClassDef)):continue
    if isinstance(item,(ast.Assign,ast.AnnAssign)):
     value=infer(item.value,local,(*stack,name))
     for target in item.targets if isinstance(item,ast.Assign) else [item.target]:
      if isinstance(target,ast.Name):local[target.id]=value
    if isinstance(item,ast.Return):result.append(infer(item.value,local,(*stack,name)))
    for key in ('body','orelse'):
     child=getattr(item,key,None)
     if isinstance(child,list):scan(child)
  scan(fn.body)
  return next((x for x in result if x),None)
 labels={}
 for line in source.splitlines()[cls.lineno-1:cls.end_lineno]:
  m=re.match(r'\s*# studio-name:([A-Za-z_]\w*)\s+(.+)',line)
  if m:labels[m[1]]=m[2].strip()[:240]
 env={};objects={}
 def visit(nodes,loop=False):
  for n in nodes:
   if isinstance(n,(ast.FunctionDef,ast.ClassDef)):continue
   if isinstance(n,(ast.Assign,ast.AnnAssign)):
    kind=infer(n.value,env)
    targets=n.targets if isinstance(n,ast.Assign) else [n.target]
    for target in targets:
     if isinstance(target,ast.Name):
      env[target.id]=kind
      # Loop-local elements belong to the enclosing group, not duplicate global rows.
      if kind and not loop and not target.id.startswith('studio_'):
       objects.setdefault(target.id,dict(name=target.id,type=kind,line=n.lineno,label=(labels.get(target.id) or '').split(' | ',1)[0] or None,description=(labels.get(target.id) or '').partition(' | ')[2]))
   for key in ('body','orelse'):
    child=getattr(n,key,None)
    if isinstance(child,list):visit(child,loop or isinstance(n,(ast.For,ast.While)))
 visit(construct.body)
 return list(objects.values())


if __name__=='__main__':
 try:
  request=json.loads(sys.stdin.buffer.read().decode('utf-8'))
  appearances={}
  objects=object_inventory(request['source'],request['scene'])
  try:value=duration(request['source'],request['scene'],appearances)
  except Exception:value=None
  cls=next(n for n in ast.parse(request['source']).body if isinstance(n,ast.ClassDef) and n.name==request['scene'])
  for line in request['source'].splitlines()[cls.lineno-1:cls.end_lineno]:
   match=re.match(r'\s*# studio-focus:([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*$',line)
   if match and match[1] in {o['name'] for o in objects} and match[2] in appearances:
    appearances[match[1]]=max(appearances.get(match[1],0),appearances[match[2]])
  print(json.dumps({'duration':value,'appearances':appearances,'objects':objects}))
 except Exception:print(json.dumps({'duration':None}))
