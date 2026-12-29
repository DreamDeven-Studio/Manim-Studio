"""Keep all renderer processes behind the editor, including on first import.

The CLI delegate that ships with pyglet 2.1 explicitly activates the Dock
and then its own process. Embedded renderers must never claim app focus.
This import hook applies only to the worker and never edits site-packages.
"""
import ast
import importlib.abc
import importlib.machinery
import os
import sys

class EmbeddedCocoa(ast.NodeTransformer):
    def visit_FunctionDef(self, node):
        if node.name == 'applicationDidFinishLaunching_':
            node.body = ast.parse('self._pyglet_loop._finished_launching = True').body
        return self.generic_visit(node)

    def visit_Call(self, node):
        attr = getattr(node.func, 'attr', '')
        if attr in ('activateIgnoringOtherApps_', 'activateWithOptions_', 'makeKeyAndOrderFront_', 'orderFrontRegardless'):
            return ast.copy_location(ast.Constant(None), node)
        if attr == 'setActivationPolicy_':
            node.args = [ast.Constant(2)]  # NSApplicationActivationPolicyProhibited
        return self.generic_visit(node)

class CocoaLoader(importlib.machinery.SourceFileLoader):
    def get_code(self, fullname):
        tree = ast.parse(self.get_source(fullname), filename=self.path)
        tree = ast.fix_missing_locations(EmbeddedCocoa().visit(tree))
        return compile(tree, self.path, 'exec')

class PygletHook(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        if fullname not in ('pyglet.app.cocoa','pyglet.window.cocoa'):
            return None
        spec = importlib.machinery.PathFinder.find_spec(fullname,path)
        if not spec or not spec.origin or not spec.origin.endswith('.py'):
            raise ImportError('Cannot guarantee background rendering in this pyglet runtime')
        spec.loader = CocoaLoader(fullname, spec.origin)
        return spec

if sys.platform == 'darwin' and os.getenv('STUDIO_EMBEDDED') == '1':
    sys.meta_path.insert(0, PygletHook())
