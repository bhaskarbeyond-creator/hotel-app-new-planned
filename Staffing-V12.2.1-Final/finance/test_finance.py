"""Run from package root with python finance/test_finance.py"""
import unittest
from model import core,operator,reserve,fleet,split,meets,minimum,STRESS

class TestEconomics(unittest.TestCase):
    def test_fees(self):
        self.assertEqual([core(u) for u in [0,1,8,10,11,18]],[0,3400,34900,43900,47200,62600])
        for u in range(1,1001):
            self.assertGreaterEqual(4500*u-core(u)-1000,100)
    def test_operator(self):
        self.assertEqual(operator(),(138000,153998,155298,True))
        self.assertEqual(operator(local=12),(138000,170998,155298,False))
        self.assertEqual(operator(delivered=11,cancel=1)[2:],(13798,False))
        self.assertTrue(operator(extra=300)[3])
        for kwargs in [dict(manual_uplift=7299),dict(local_uplift=301),dict(extra=301),dict(h=3)]:
            self.assertFalse(operator(**kwargs)[3])
    def test_split(self):
        for x in range(10001):
            a,b=split(x,classification='VERIFIED_INCREMENTAL')
            self.assertEqual(a+b,x)
            self.assertLessEqual(100*a,55*x)
        for flag in ('UNVERIFIED','PREPAID','ORDINARY','DUPLICATE','REVERSED','DISPUTED','FAILED','UNKNOWN'):
            self.assertEqual(split(50000,classification=flag),(0,0))
        self.assertEqual(split(400,50,50,300,classification='VERIFIED_INCREMENTAL'),(0,0))
    def test_reserve(self):
        self.assertEqual(reserve(),(3711840,4000000,1920000))
        self.assertEqual(reserve(claims=64)[1],6202380)
        self.assertEqual(reserve(claims=64,additional=500,retries=1)[1],6228480)
    def test_fleet(self):
        self.assertEqual(fleet(),(3020800,2721024,141136))
        self.assertEqual(fleet(success=24),(5660800,2721024,2043950))
        self.assertEqual(fleet(extra=200000)[2],-11390)
        self.assertEqual(fleet(k=0,adopt=0),(0,1816971,-1816971))
        self.assertEqual(fleet(a=1,b=1),(3390600,2849821,311295))
        self.assertEqual(fleet(k=48,adopt=24)[2],-312767)
        self.assertEqual(fleet(drag=0)[2],224322)
    def test_minimum(self):
        for target,b in [(30,34),(35,55)]:
            self.assertEqual(minimum([{}],target,64,64),(119900*b,0,b))
            self.assertFalse(meets(fleet(b=b-1),target))
            self.assertTrue(meets(fleet(b=b),target))
        self.assertIsNone(minimum([{}],30,1,1))
        self.assertEqual(minimum(STRESS,30,48,48),(12252600,26,48))
        self.assertIsNone(minimum(STRESS,35,48,48))
        self.assertIsNone(minimum([dict(tax=10000)],30,1,1))
    def test_invalid(self):
        for func in [lambda:core(1.2),lambda:core(True),lambda:operator(delivered=13),
                     lambda:split(50,-100),lambda:fleet(b=.2),lambda:fleet(success=33),
                     lambda:reserve(k=0),lambda:minimum([dict(success=24)],30,1,1)]:
            with self.assertRaises(ValueError):func()
if __name__=='__main__':
    unittest.main()
